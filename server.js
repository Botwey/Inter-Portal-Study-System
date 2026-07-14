require('dotenv').config();

const express = require('express');
const cors = require('cors');
const fs = require('fs');
const multer = require('multer');
const mysql = require('mysql2/promise');
const path = require('path');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { createBigBlueButtonMeeting, getBigBlueButtonConfig, joinBigBlueButtonMeeting } = require('./utils/bbb');
const { getGoogleClassroomConfig, isGoogleClassroomConfigured, validateGoogleClassroomApi, createGoogleClassroomCourse, findGoogleClassroomCourse, findOrCreateGoogleClassroomCourse, listGoogleClassroomCourses, getGoogleClassroomCourse, createGoogleClassroomTopic, createGoogleClassroomAnnouncement, buildGoogleClassroomJoinLink, getGoogleClassroomAssistantReply } = require('./utils/googleClassroom');
const { getMoodleConfig, isMoodleConfigured, listMoodleCourses } = require('./utils/moodle');

const app = express();
const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;

// In a real application, this secret should be stored in an environment variable
const JWT_SECRET = process.env.JWT_SECRET || 'your-super-secret-key';
const HF_MODEL = process.env.HF_MODEL || 'microsoft/Phi-3-mini-4k-instruct';
const HF_API_URL = process.env.HF_API_URL || `https://api-inference.huggingface.co/models/${HF_MODEL}`;

const uploadDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: uploadDir,
  filename: (req, file, cb) => {
    const timestamp = Date.now();
    const safeName = file.originalname.replace(/[^a-zA-Z0-9.\-_]/g, '_');
    cb(null, `${timestamp}-${safeName}`);
  }
});
const upload = multer({ storage });

app.use(cors());
app.use(express.json({ strict: false }));
app.use(express.static(__dirname));

const defaultCourses = [
  {
    title: 'Mathematics',
    description: 'Fundamental mathematics covering algebra, geometry, and calculus.',
    level: 'Level 100'
  },
  {
    title: 'Computer Science',
    description: 'Introduction to computing, algorithms, and problem solving.',
    level: 'Level 100'
  },
  {
    title: 'English Language',
    description: 'Grammar, writing, and literacy skills for academic success.',
    level: 'Level 100'
  },
  {
    title: 'Economics',
    description: 'Principles of economics, markets, and decision-making.',
    level: 'Level 100'
  },
  {
    title: 'Introduction to Programming',
    description: 'Beginner programming skills with practical examples.',
    level: 'Level 100'
  }
];

const demoEnrollmentKeys = [];
const demoCourses = defaultCourses.map((course, index) => ({
  id: index + 1,
  title: course.title,
  description: course.description,
  level: course.level,
  instructor: 'Admin',
  teacherId: null,
  createdAt: new Date().toISOString()
}));
const demoLibraryBooks = [];
const demoCourseResources = [];
const demoCourseEnrollments = [];
const demoQuizzes = [];
let demoNotifications = [
  { id: 1, target: 'student', title: 'New assignment', message: 'Physics lab report is due Friday at 5:00 PM.' },
  { id: 2, target: 'student', title: 'Reminder', message: 'Your Algebra quiz review session starts tomorrow at 10:30 AM.' },
  { id: 3, target: 'teacher', title: 'System update', message: 'Student progress dashboards are updating in real time.' }
];
const activeSessions = new Map();

const dbConfig = {
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'study_system',
  waitForConnections: true,
  connectionLimit: 10,
};

const MAX_STUDENT_ACCOUNTS = 50;

let pool;
let dbEnabled = true;
const demoSubmissions = [];
// Fallback users with hashed passwords
const fallbackUsers = [
    { id: 1, username: 'Ishmeal', passwordHash: bcrypt.hashSync('Ishmeal13', 10), role: 'admin' },
    { id: 2, username: 'teacher', passwordHash: bcrypt.hashSync('teacher123', 10), role: 'teacher' },
    { id: 3, username: 'student', passwordHash: bcrypt.hashSync('student123', 10), role: 'student' },
];

async function getPool() {
  if (!pool) {
    pool = mysql.createPool(dbConfig);
  }
  return pool;
}

async function initializeDatabase() {
  try {
    const connection = await mysql.createConnection({
      host: dbConfig.host,
      user: dbConfig.user,
      password: dbConfig.password,
    });

    await connection.query('CREATE DATABASE IF NOT EXISTS study_system');
    await connection.end();

    const dbPool = await getPool();
    await dbPool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id INT AUTO_INCREMENT PRIMARY KEY,
        username VARCHAR(100) NOT NULL,
        password VARCHAR(255) NOT NULL,
        role VARCHAR(20) NOT NULL,
        full_name VARCHAR(255) NULL,
        index_number VARCHAR(100) NULL UNIQUE,
        student_id VARCHAR(100) NULL UNIQUE,
        last_login TIMESTAMP NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    try {
      await dbPool.query('ALTER TABLE users DROP INDEX username');
    } catch (error) {
      if (!/key|index/i.test(error.message)) {
        console.warn('Unable to drop username index:', error.message);
      }
    }

    try {
      await dbPool.query('ALTER TABLE users ADD COLUMN full_name VARCHAR(255) NULL');
    } catch (error) {
      if (!/Duplicate column|already exists/i.test(error.message)) {
        console.warn('Unable to add full_name column:', error.message);
      }
    }

    try {
      await dbPool.query('ALTER TABLE users ADD COLUMN index_number VARCHAR(100) NULL UNIQUE');
    } catch (error) {
      if (!/Duplicate column|already exists/i.test(error.message)) {
        console.warn('Unable to add index_number column:', error.message);
      }
    }

    try {
      await dbPool.query('ALTER TABLE users ADD COLUMN student_id VARCHAR(100) NULL UNIQUE');
    } catch (error) {
      if (!/Duplicate column|already exists/i.test(error.message)) {
        console.warn('Unable to add student_id column:', error.message);
      }
    }

    try {
      await dbPool.query('ALTER TABLE users ADD COLUMN last_login TIMESTAMP NULL');
    } catch (error) {
      if (!/Duplicate column|already exists/i.test(error.message)) {
        console.warn('Unable to add last_login column:', error.message);
      }
    }

    await dbPool.query(`
      CREATE TABLE IF NOT EXISTS quizzes (
        id INT AUTO_INCREMENT PRIMARY KEY,
        title VARCHAR(255) NOT NULL,
        created_by INT NOT NULL,
        course_id INT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (created_by) REFERENCES users(id),
        FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE SET NULL
      )
    `);

    try {
      await dbPool.query('ALTER TABLE quizzes ADD COLUMN course_id INT NULL');
    } catch (error) {
      if (!/Duplicate column|already exists|Duplicate column name/i.test(error.message)) {
        console.warn('Unable to migrate quizzes.course_id:', error.message);
      }
    }

    await dbPool.query(`
      CREATE TABLE IF NOT EXISTS quiz_questions (
        id INT AUTO_INCREMENT PRIMARY KEY,
        quiz_id INT NOT NULL,
        question TEXT NOT NULL,
        options JSON NOT NULL,
        answer VARCHAR(255) NOT NULL,
        FOREIGN KEY (quiz_id) REFERENCES quizzes(id) ON DELETE CASCADE
      )
    `);

    await dbPool.query(`
      CREATE TABLE IF NOT EXISTS quiz_submissions (
        id INT AUTO_INCREMENT PRIMARY KEY,
        quiz_id INT NOT NULL,
        user_id INT NOT NULL,
        score INT NOT NULL,
        total INT NOT NULL,
        feedback TEXT NULL,
        evaluator_id INT NULL,
        evaluated_at TIMESTAMP NULL,
        submitted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (quiz_id) REFERENCES quizzes(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id),
        FOREIGN KEY (evaluator_id) REFERENCES users(id)
      )
    `);

    await dbPool.query(`
      CREATE TABLE IF NOT EXISTS courses (
        id INT AUTO_INCREMENT PRIMARY KEY,
        title VARCHAR(255) NOT NULL,
        description TEXT NOT NULL,
        instructor VARCHAR(255) NULL,
        level VARCHAR(50) NULL,
        teacher_id INT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    try {
      await dbPool.query('ALTER TABLE courses ADD COLUMN level VARCHAR(50) NULL');
    } catch (error) {
      if (!/Duplicate column|already exists|Duplicate column name/i.test(error.message)) {
        console.warn('Unable to migrate courses.level:', error.message);
      }
    }

    try {
      await dbPool.query('ALTER TABLE courses ADD COLUMN teacher_id INT NULL');
    } catch (error) {
      if (!/Duplicate column|already exists|Duplicate column name/i.test(error.message)) {
        console.warn('Unable to migrate courses.teacher_id:', error.message);
      }
    }

    try {
      await dbPool.query('ALTER TABLE courses ADD COLUMN created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP');
    } catch (error) {
      if (!/Duplicate column|already exists|Duplicate column name/i.test(error.message)) {
        console.warn('Unable to migrate courses.created_at:', error.message);
      }
    }

    await dbPool.query(`
      CREATE TABLE IF NOT EXISTS enrollment_keys (
        id INT AUTO_INCREMENT PRIMARY KEY,
        teacher_id INT NOT NULL,
        key_code VARCHAR(50) NOT NULL UNIQUE,
        title VARCHAR(255) NOT NULL,
        purpose VARCHAR(100) NOT NULL DEFAULT 'Class',
        level VARCHAR(50) NULL,
        course_id INT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        used_by INT NULL,
        used_at TIMESTAMP NULL,
        is_active TINYINT(1) NOT NULL DEFAULT 1,
        FOREIGN KEY (teacher_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (used_by) REFERENCES users(id),
        FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE SET NULL
      )
    `);

    try {
      await dbPool.query('ALTER TABLE enrollment_keys ADD COLUMN level VARCHAR(50) NULL');
    } catch (error) {
      if (!/Duplicate column|already exists|Duplicate column name/i.test(error.message)) {
        console.warn('Unable to add level column to enrollment_keys:', error.message);
      }
    }

    try {
      await dbPool.query('ALTER TABLE enrollment_keys ADD COLUMN course_id INT NULL');
    } catch (error) {
      if (!/Duplicate column|already exists|Duplicate column name/i.test(error.message)) {
        console.warn('Unable to add course_id column to enrollment_keys:', error.message);
      }
    }

    await dbPool.query(`
      CREATE TABLE IF NOT EXISTS library_books (
        id INT AUTO_INCREMENT PRIMARY KEY,
        title VARCHAR(255) NOT NULL,
        author VARCHAR(255) NULL,
        subject VARCHAR(100) NULL,
        description TEXT NULL,
        link VARCHAR(512) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await dbPool.query(`
      CREATE TABLE IF NOT EXISTS course_enrollments (
        id INT AUTO_INCREMENT PRIMARY KEY,
        course_id INT NULL,
        user_id INT NOT NULL,
        enrolled_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);

    try {
      const [columns] = await dbPool.query('SHOW COLUMNS FROM course_enrollments');
      const hasUserId = columns.some(column => column.Field === 'user_id');
      const hasStudentId = columns.some(column => column.Field === 'student_id');
      if (!hasUserId && hasStudentId) {
        await dbPool.query('ALTER TABLE course_enrollments CHANGE COLUMN student_id user_id INT NOT NULL');
      } else if (!hasUserId) {
        await dbPool.query('ALTER TABLE course_enrollments ADD COLUMN user_id INT NOT NULL');
      }
    } catch (error) {
      if (!/Duplicate column|already exists|doesn't exist|Unknown column/i.test(error.message)) {
        console.warn('Unable to migrate course_enrollments user_id:', error.message);
      }
    }

    await dbPool.query(`
      CREATE TABLE IF NOT EXISTS course_resources (
        id INT AUTO_INCREMENT PRIMARY KEY,
        course_id INT NOT NULL,
        teacher_id INT NOT NULL,
        title VARCHAR(255) NOT NULL,
        description TEXT NULL,
        resource_type VARCHAR(50) NULL,
        link VARCHAR(1024) NULL,
        file_path VARCHAR(1024) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE,
        FOREIGN KEY (teacher_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);

    await dbPool.query(`
      CREATE TABLE IF NOT EXISTS notifications (
        id INT AUTO_INCREMENT PRIMARY KEY,
        target VARCHAR(20) NOT NULL,
        title VARCHAR(255) NOT NULL,
        message TEXT NOT NULL,
        created_by INT NULL,
        created_by_role VARCHAR(20) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
      )
    `);

    // Hash password before inserting default users
    const salt = await bcrypt.genSalt(10);
    const adminPassword = await bcrypt.hash('Ishmeal13', salt);
    const teacherPassword = await bcrypt.hash('teacher123', salt);
    const studentPassword = await bcrypt.hash('student123', salt);

    await dbPool.query(
      `INSERT INTO users (username, password, role) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE password = VALUES(password), role = VALUES(role)`,
      ['Ishmeal', adminPassword, 'admin']
    );
    await dbPool.query(
      `INSERT INTO users (username, password, role) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE password = VALUES(password), role = VALUES(role)`,
      ['teacher', teacherPassword, 'teacher']
    );
    await dbPool.query(
      `INSERT INTO users (username, password, role) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE password = VALUES(password), role = VALUES(role)`,
      ['student', studentPassword, 'student']
    );

    const [courseCountRows] = await dbPool.query('SELECT COUNT(*) AS count FROM courses');
    const courseCount = Array.isArray(courseCountRows) && courseCountRows.length ? courseCountRows[0].count : 0;
    if (courseCount === 0) {
      for (const course of defaultCourses) {
        await dbPool.query(
          'INSERT INTO courses (title, description, level, instructor, teacher_id) VALUES (?, ?, ?, ?, ?)',
          [course.title, course.description, course.level, 'Admin', null]
        );
      }
    }

    console.log('MySQL database initialized successfully.');
  } catch (error) {
    dbEnabled = false;
    console.warn('MySQL initialization warning:', error.message);
    console.warn('Falling back to in-memory demo login. Set DB_USER, DB_PASSWORD, and DB_NAME to enable MySQL.');
  }
}


function findFallbackUser(username, role) {
  return fallbackUsers.find(
    (user) => user.username === username && user.role === role
  );
}

function markActiveUser(user) {
  if (!user?.id) return;
  activeSessions.set(String(user.id), {
    id: user.id,
    username: user.username,
    role: user.role,
    fullName: user.full_name || user.fullName || null,
    studentId: user.student_id || user.studentId || null,
    lastSeen: Date.now(),
    expiresAt: Date.now() + 1000 * 60 * 60 * 2
  });
}

function removeActiveUser(userId) {
  if (!userId) return;
  activeSessions.delete(String(userId));
}

function getActiveUsers() {
  const now = Date.now();
  for (const [key, session] of activeSessions.entries()) {
    if (session.expiresAt <= now) {
      activeSessions.delete(key);
    }
  }

  return Array.from(activeSessions.values()).sort((a, b) => b.lastSeen - a.lastSeen);
}

function generateToken(user) {
  return jwt.sign(
    {
      id: user.id,
      username: user.username,
      role: user.role,
      studentId: user.student_id || user.studentId || null
    },
    JWT_SECRET,
    { expiresIn: '2h' }
  );
}

async function generateStudentId(indexNumber = null, dbPool = null) {
  const prefix = '1020409';
  const numericSuffix = String(indexNumber || '').replace(/\D/g, '').slice(-3);
  let startSuffix = /^\d{3}$/.test(numericSuffix) ? numericSuffix : '001';

  if (!dbPool) {
    return `${prefix}${startSuffix}`;
  }

  let candidateSuffix = startSuffix;
  while (true) {
    const candidateId = `${prefix}${candidateSuffix}`;
    const [rows] = await dbPool.query('SELECT id FROM users WHERE student_id = ? LIMIT 1', [candidateId]);
    if (!rows.length) {
      return candidateId;
    }

    candidateSuffix = String(Number(candidateSuffix) + 1).padStart(3, '0');
    if (Number(candidateSuffix) > 999) {
      throw new Error('No available student ID suffix available.');
    }
  }
}

function generateEnrollmentKey() {
  const letters = Array.from({ length: 3 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');
  const numbers = String(Math.floor(1000 + Math.random() * 9000));
  return `${letters}${numbers}`;
}

async function countStudentAccounts(dbPool) {
  const [rows] = await dbPool.query("SELECT COUNT(*) AS total FROM users WHERE role = 'student'");
  return Number(rows[0]?.total || 0);
}

function sanitizeUsername(value) {
  return (value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, 24) || 'user';
}

function getLastName(fullName) {
  const parts = (fullName || '').trim().split(/\s+/).filter(Boolean);
  return parts.length > 1 ? parts[parts.length - 1] : parts[0] || 'user';
}

async function generateUniqueUsername(fullName, role, dbPool) {
  const lastName = sanitizeUsername(getLastName(fullName));
  let candidate = lastName || 'user';
  let counter = 1;

  while (true) {
    const [rows] = await dbPool.query('SELECT id FROM users WHERE username = ? LIMIT 1', [candidate]);
    if (!rows.length) {
      return candidate;
    }
    candidate = `${lastName || 'user'}${counter}`;
    counter += 1;
  }
}

async function authenticateUser({ username, password, role, dbPool }) {
  if (!['student', 'teacher', 'admin'].includes(role)) {
    return null;
  }

  const [rows] = await dbPool.query(
    'SELECT * FROM users WHERE username = ? AND role = ?',
    [username, role]
  );

  const existingUser = rows[0];
  if (!existingUser) {
    return null;
  }

  const valid = await bcrypt.compare(password, existingUser.password);
  if (!valid) {
    return null;
  }

  if (!existingUser.student_id && role === 'student') {
    const studentId = await generateStudentId(existingUser.index_number, dbPool);
    await dbPool.query('UPDATE users SET student_id = ?, last_login = CURRENT_TIMESTAMP WHERE id = ?', [studentId, existingUser.id]);
    existingUser.student_id = studentId;
  } else {
    await dbPool.query('UPDATE users SET last_login = CURRENT_TIMESTAMP WHERE id = ?', [existingUser.id]);
  }

  return existingUser;
}

function authenticateToken(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) {
    return res.status(401).json({ success: false, message: 'Missing auth token.' });
  }

  jwt.verify(token, JWT_SECRET, (err, payload) => {
    if (err) {
      return res.status(401).json({ success: false, message: 'Invalid or expired token.' });
    }
    req.user = payload;
    markActiveUser(payload);
    next();
  });
}

function isAdmin(req, res, next) {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Admin access required.' });
  }
  next();
}

function getLocalChatReply(message) {
  const normalizedMessage = (message || '').toLowerCase();

  if (normalizedMessage.includes('quiz')) {
    return 'You can open the Quiz section from the sidebar and try the built-in assessment.';
  }
  if (normalizedMessage.includes('enroll') || normalizedMessage.includes('key')) {
    return 'Use the Join Class option and enter your teacher-issued enrollment key to access a class or test.';
  }
  if (normalizedMessage.includes('login') || normalizedMessage.includes('password')) {
    return 'Use your username, password, and role to sign in. Students should choose Student when logging in.';
  }
  if (normalizedMessage.includes('textbook') || normalizedMessage.includes('book')) {
    return 'Open the Library section for free textbooks and study resources.';
  }
  if (normalizedMessage.includes('teacher')) {
    return 'Teachers can create enrollment keys and review quiz submissions from their portal.';
  }

  return 'I can still help with study basics. Ask me about quizzes, enrollment keys, login, textbooks, or dashboard progress.';
}

async function getFreeAiReply(message) {
  const prompt = `You are a helpful study assistant for a student portal. Answer briefly and clearly. User: ${message}`;

  try {
    const response = await fetch(HF_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ inputs: prompt })
    });

    if (!response.ok) {
      throw new Error(`Free AI request failed with status ${response.status}`);
    }

    const data = await response.json();
    const output =
      (Array.isArray(data) && data[0]?.generated_text) ||
      data?.generated_text ||
      (Array.isArray(data) && data[0]?.text) ||
      data?.[0]?.text ||
      '';

    if (typeof output === 'string' && output.trim()) {
      const cleaned = output
        .replace(/^assistant\s*:\s*/i, '')
        .replace(new RegExp(`^${prompt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i'), '')
        .trim();

      if (cleaned) {
        return cleaned;
      }
    }
  } catch (error) {
    console.warn('Free AI reply request failed:', error.message);
  }

  return getLocalChatReply(message);
}

app.post('/api/register', async (req, res) => {
  const { fullName, password, role, indexNumber } = req.body;

  if (!fullName || !password || !role) {
    return res.status(400).json({ success: false, message: 'Please provide your full name, password, and role.' });
  }

  if (!['student', 'teacher'].includes(role)) {
    return res.status(400).json({ success: false, message: 'Role must be student or teacher.' });
  }

  if (typeof password !== 'string' || password.length < 6) {
    return res.status(400).json({ success: false, message: 'Password must be at least 6 characters long.' });
  }

  if (!/^[A-Za-z0-9]+$/.test(password)) {
    return res.status(400).json({ success: false, message: 'Password must contain only letters and numbers.' });
  }

  if (role === 'student' && !indexNumber) {
    return res.status(400).json({ success: false, message: 'Students must provide an index number.' });
  }

  try {
    if (!dbEnabled) {
      const existingUser = fallbackUsers.find((user) => user.role === role && user.username === `${role}-${sanitizeUsername(fullName)}`);
      if (existingUser) {
        return res.status(409).json({ success: false, message: 'An account with that name already exists. Please choose a different full name.' });
      }

      const username = sanitizeUsername(getLastName(fullName)) || 'user';
      const newUser = {
        id: fallbackUsers.length + 1,
        username,
        role,
        fullName,
        indexNumber: role === 'student' ? indexNumber : null,
        passwordHash: await bcrypt.hash(password, 10),
        studentId: generateStudentId()
      };
      fallbackUsers.push(newUser);

      const token = generateToken(newUser);
      return res.json({
        success: true,
        message: 'Account created successfully.',
        token,
        user: { id: newUser.id, username: newUser.username, role: newUser.role, studentId: newUser.studentId }
      });
    }

    const dbPool = await getPool();

    if (role === 'student') {
      const studentCount = await countStudentAccounts(dbPool);
      if (studentCount >= MAX_STUDENT_ACCOUNTS) {
        return res.status(403).json({ success: false, message: `Student account limit reached. Only ${MAX_STUDENT_ACCOUNTS} students are allowed.` });
      }

      const [indexRows] = await dbPool.query('SELECT id FROM users WHERE index_number = ? LIMIT 1', [indexNumber]);
      if (indexRows.length) {
        return res.status(409).json({ success: false, message: 'That index number is already registered.' });
      }
    }

    const username = await generateUniqueUsername(fullName, role, dbPool);
    const hashedPassword = await bcrypt.hash(password, 10);
    const studentId = role === 'student' ? await generateStudentId(indexNumber, dbPool) : null;

    const [result] = await dbPool.query(
      'INSERT INTO users (username, password, role, full_name, index_number, student_id, last_login) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)',
      [username, hashedPassword, role, fullName, role === 'student' ? indexNumber : null, studentId]
    );

    return res.json({
      success: true,
      message: 'Account created successfully.',
      username,
      user: {
        id: result.insertId,
        username,
        role,
        fullName,
        indexNumber: role === 'student' ? indexNumber : null,
        studentId
      }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Account creation failed.', error: error.message });
  }
});

app.post('/api/login', async (req, res) => {
  const { username, password, role } = req.body;

  if (!username || !password || !role) {
    return res.status(400).json({ success: false, message: 'Please provide username, password, and role.' });
  }

  try {
    if (!dbEnabled) {
      const existingUser = findFallbackUser(username, role);
      if (existingUser) {
        const valid = await bcrypt.compare(password, existingUser.passwordHash);
        if (!valid) {
          return res.status(401).json({ success: false, message: 'Invalid username, password, or role.' });
        }

        const token = generateToken(existingUser);
        return res.json({
          success: true,
          message: 'Login successful (demo mode)',
          token,
          user: { id: existingUser.id, username: existingUser.username, role: existingUser.role, studentId: existingUser.studentId || existingUser.student_id || null }
        });
      }

      return res.status(401).json({ success: false, message: 'Invalid username, password, or role.' });
    }

    const dbPool = await getPool();
    const user = await authenticateUser({ username, password, role, dbPool });

    if (!user) {
      return res.status(401).json({ success: false, message: 'Invalid username, password, or role.' });
    }

    const token = generateToken(user);
    return res.json({
      success: true,
      message: 'Login successful',
      token,
      user: { id: user.id, username: user.username, role: user.role, studentId: user.student_id || null }
    });
  } catch (error) {
    if (error.code === 'ER_ACCESS_DENIED_ERROR' || error.code === 'ER_BAD_DB_ERROR') {
      dbEnabled = false;
      const existingUser = findFallbackUser(username, role);
      if (existingUser) {
        const valid = await bcrypt.compare(password, existingUser.passwordHash);
        if (!valid) {
          return res.status(401).json({ success: false, message: 'Invalid username, password, or role.' });
        }
        const token = generateToken(existingUser);
        return res.json({
          success: true,
          message: 'Login successful (demo fallback)',
          token,
          user: { id: existingUser.id, username: existingUser.username, role: existingUser.role, studentId: existingUser.studentId || existingUser.student_id || null }
        });
      }
    }
    return res.status(500).json({ success: false, message: 'Login server error.', error: error.message });
  }
});

app.post('/api/chatbot', authenticateToken, async (req, res) => {
  let message = '';

  try {
    message = (req.body && req.body.message) ? req.body.message.toString().trim() : '';
  } catch (error) {
    message = '';
  }

  if (!message) {
    return res.status(400).json({ success: false, message: 'Please provide a message.' });
  }

  try {
    const reply = await getFreeAiReply(message);
    return res.json({ success: true, reply });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Unable to generate a reply right now.', error: error.message });
  }
});

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', mysql: dbEnabled ? 'enabled' : 'disabled' });
});

app.post('/api/enrollment-keys', authenticateToken, async (req, res) => {
  const { title, purpose = 'Class', level = null, courseId = null } = req.body;
  if (req.user.role !== 'teacher') {
    return res.status(403).json({ success: false, message: 'Only teachers can create enrollment keys.' });
  }
  if (!title) {
    return res.status(400).json({ success: false, message: 'Please provide a class or test title.' });
  }

  const keyCode = generateEnrollmentKey();

  try {
    if (!dbEnabled) {
      const record = { id: demoEnrollmentKeys.length + 1, teacherId: req.user.id, keyCode, title, purpose, level, courseId, usedBy: null, usedAt: null, isActive: true };
      demoEnrollmentKeys.push(record);
      return res.json({ success: true, message: 'Enrollment key created.', key: keyCode, title, purpose, level, courseId });
    }

    const columns = ['teacher_id', 'key_code', 'title', 'purpose', 'is_active'];
    const values = [req.user.id, keyCode, title, purpose, 1];

    if (level) {
      columns.push('level');
      values.push(level);
    }
    if (courseId) {
      columns.push('course_id');
      values.push(courseId);
    }

    const dbPool = await getPool();
    await dbPool.query(`INSERT INTO enrollment_keys (${columns.join(', ')}) VALUES (?)`, [values]);

    return res.json({ success: true, message: 'Enrollment key created.', key: keyCode, title, purpose, level, courseId });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Unable to create enrollment key.', error: error.message });
  }
});

app.get('/api/enrollment-keys', authenticateToken, async (req, res) => {
  if (req.user.role !== 'teacher') {
    return res.status(403).json({ success: false, message: 'Only teachers can view enrollment keys.' });
  }

  try {
    if (!dbEnabled) {
      return res.json({ success: true, keys: demoEnrollmentKeys.filter(key => key.teacherId === req.user.id) });
    }

    const dbPool = await getPool();
    const [rows] = await dbPool.query(
      'SELECT id, key_code AS keyCode, title, purpose, level, course_id AS courseId, used_by AS usedBy, used_at AS usedAt, is_active AS isActive FROM enrollment_keys WHERE teacher_id = ? ORDER BY created_at DESC',
      [req.user.id]
    );
    return res.json({ success: true, keys: rows });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Unable to load enrollment keys.', error: error.message });
  }
});

app.post('/api/enrollment-keys/:id/terminate', authenticateToken, async (req, res) => {
  if (req.user.role !== 'teacher') {
    return res.status(403).json({ success: false, message: 'Only teachers can terminate enrollment keys.' });
  }

  try {
    if (!dbEnabled) {
      const record = demoEnrollmentKeys.find(item => item.id === Number(req.params.id) && item.teacherId === req.user.id);
      if (!record) {
        return res.status(404).json({ success: false, message: 'Enrollment key not found.' });
      }
      record.isActive = false;
      record.terminatedAt = new Date().toISOString();
      return res.json({ success: true, message: 'Enrollment key terminated.' });
    }

    const dbPool = await getPool();
    const [result] = await dbPool.query('UPDATE enrollment_keys SET is_active = 0 WHERE id = ? AND teacher_id = ?', [req.params.id, req.user.id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ success: false, message: 'Enrollment key not found.' });
    }

    return res.json({ success: true, message: 'Enrollment key terminated.' });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Unable to terminate enrollment key.', error: error.message });
  }
});

app.post('/api/enroll', authenticateToken, async (req, res) => {
  const { key, level = null, courseId = null } = req.body;
  if (req.user.role !== 'student') {
    return res.status(403).json({ success: false, message: 'Only students can join with an enrollment key.' });
  }
  if (!key) {
    return res.status(400).json({ success: false, message: 'Please provide an enrollment key.' });
  }

  try {
    if (!dbEnabled) {
      const record = demoEnrollmentKeys.find(item => item.keyCode === key);
      if (!record || !record.isActive) {
        return res.status(400).json({ success: false, message: 'This enrollment key is invalid or has been terminated.' });
      }
      if (record.level && level && record.level !== level) {
        return res.status(400).json({ success: false, message: 'This enrollment key is for a different level.' });
      }
      if (courseId && record.courseId && Number(courseId) !== Number(record.courseId)) {
        return res.status(400).json({ success: false, message: 'This key does not match the selected course.' });
      }
      record.usedBy = req.user.id;
      record.usedAt = new Date().toISOString();
      if (record.courseId) {
        const existing = demoCourseEnrollments.find(e => e.courseId === record.courseId && e.studentId === req.user.id);
        if (!existing) {
          demoCourseEnrollments.push({ id: demoCourseEnrollments.length + 1, courseId: record.courseId, studentId: req.user.id, enrollmentKeyId: record.id, enrolledAt: new Date().toISOString() });
        }
      }
      return res.json({ success: true, message: 'You joined the class or test successfully.', enrollment: { title: record.title, purpose: record.purpose, level: record.level } });
    }

    const dbPool = await getPool();
    const [rows] = await dbPool.query('SELECT * FROM enrollment_keys WHERE key_code = ? AND is_active = 1', [key]);
    const record = rows[0];
    if (!record) {
      return res.status(400).json({ success: false, message: 'This enrollment key is invalid or has been terminated.' });
    }
    if (record.level && level && record.level !== level) {
      return res.status(400).json({ success: false, message: 'This enrollment key is for a different level.' });
    }
    if (courseId && record.course_id && Number(courseId) !== Number(record.course_id)) {
      return res.status(400).json({ success: false, message: 'This key does not match the selected course.' });
    }

    await dbPool.query('UPDATE enrollment_keys SET used_by = ?, used_at = CURRENT_TIMESTAMP WHERE id = ?', [req.user.id, record.id]);
    if (record.course_id) {
      const [existingEnrollment] = await dbPool.query('SELECT id FROM course_enrollments WHERE course_id = ? AND user_id = ? LIMIT 1', [record.course_id, req.user.id]);
      if (!existingEnrollment.length) {
        await dbPool.query('INSERT INTO course_enrollments (course_id, user_id) VALUES (?, ?)', [record.course_id, req.user.id]);
      }
    }

    return res.json({ success: true, message: 'You joined the class or test successfully.', enrollment: { title: record.title, purpose: record.purpose, level: record.level } });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Unable to process enrollment.', error: error.message });
  }
});

app.get('/api/classroom/config', authenticateToken, (req, res) => {
  const { baseUrl, secret } = getBigBlueButtonConfig();
  const bbbConfigured = Boolean(baseUrl && secret);
  const googleConfigured = isGoogleClassroomConfigured();
  const moodleConfigured = isMoodleConfigured();

  return res.json({
    success: true,
    configured: bbbConfigured || googleConfigured || moodleConfigured,
    bbbConfigured,
    googleConfigured,
    moodleConfigured,
    bbbBaseUrl: baseUrl || null,
    moodleBaseUrl: process.env.MOODLE_URL || null
  });
});

app.get('/api/classroom/courses', authenticateToken, async (req, res) => {
  if (req.user.role !== 'teacher' && req.user.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Only teachers and admins can list Google Classroom courses.' });
  }

  const googleConfigured = isGoogleClassroomConfigured();
  if (!googleConfigured) {
    return res.status(503).json({ success: false, message: 'Google Classroom is not configured for this server.' });
  }

  try {
    const courses = await listGoogleClassroomCourses({ pageSize: 20 });
    return res.json({ success: true, courses });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to list Google Classroom courses.', error: error.message });
  }
});

app.post('/api/classroom/courses/:courseId/topics', authenticateToken, async (req, res) => {
  if (req.user.role !== 'teacher' && req.user.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Only teachers and admins can create Classroom topics.' });
  }

  const { courseId } = req.params;
  const { name, description } = req.body || {};

  if (!courseId || !name) {
    return res.status(400).json({ success: false, message: 'Please provide a course ID and topic name.' });
  }

  const googleConfigured = isGoogleClassroomConfigured();
  if (!googleConfigured) {
    return res.status(503).json({ success: false, message: 'Google Classroom is not configured for this server.' });
  }

  try {
    const topic = await createGoogleClassroomTopic({ courseId, name, description });
    return res.json({ success: true, message: 'Topic created successfully.', topic, courseId });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to create the Classroom topic.', error: error.message });
  }
});

app.post('/api/classroom/courses/:courseId/announcements', authenticateToken, async (req, res) => {
  if (req.user.role !== 'teacher' && req.user.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Only teachers and admins can post Classroom announcements.' });
  }

  const { courseId } = req.params;
  const { text } = req.body || {};

  if (!courseId || !text) {
    return res.status(400).json({ success: false, message: 'Please provide a course ID and announcement text.' });
  }

  const googleConfigured = isGoogleClassroomConfigured();
  if (!googleConfigured) {
    return res.status(503).json({ success: false, message: 'Google Classroom is not configured for this server.' });
  }

  try {
    const announcement = await createGoogleClassroomAnnouncement({ courseId, text });
    return res.json({ success: true, message: 'Announcement posted successfully.', announcement, courseId });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to post the Classroom announcement.', error: error.message });
  }
});

app.get('/api/classroom/moodle/courses', authenticateToken, async (req, res) => {
  if (!['student', 'teacher', 'admin'].includes(req.user.role)) {
    return res.status(403).json({ success: false, message: 'You do not have permission to list Moodle courses.' });
  }

  if (!isMoodleConfigured()) {
    return res.status(503).json({ success: false, message: 'Moodle is not configured for this server.' });
  }

  try {
    const courses = await listMoodleCourses();
    return res.json({ success: true, courses });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to list Moodle courses.', error: error.message });
  }
});

app.post('/api/classroom/meetings', authenticateToken, async (req, res) => {
  if (req.user.role !== 'teacher') {
    return res.status(403).json({ success: false, message: 'Only teachers can start live classroom sessions.' });
  }

  const {
    provider = 'bbb',
    title = 'Live Classroom',
    meetingId = `class-${req.user.id}-${Date.now()}`
  } = req.body || {};

  const { baseUrl, secret } = getBigBlueButtonConfig();
  const googleConfigured = isGoogleClassroomConfigured();

  if (provider === 'google') {
    if (!googleConfigured) {
      return res.status(503).json({ success: false, message: 'Google Classroom is not configured for this server.' });
    }

    try {
      const course = await createGoogleClassroomCourse({
        name: title,
        description: `Course created by ${req.user.username} for ${title}`
      });

      return res.json({
        success: true,
        message: 'Google Classroom course created successfully.',
        classId: course.id,
        joinUrl: buildGoogleClassroomJoinLink(course.id),
        provider: 'google'
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: 'Failed to create the Google Classroom course.', error: error.message });
    }
  }

  if (!baseUrl || !secret) {
    const fallbackUrl = `/classroom-demo.html?meetingId=${encodeURIComponent(meetingId)}&title=${encodeURIComponent(title)}`;
    return res.json({
      success: true,
      message: 'Using the built-in classroom demo room.',
      meetingId,
      joinUrl: fallbackUrl,
      moderatorPassword: 'demo',
      attendeePassword: 'demo',
      fallbackMode: true,
      provider: 'bbb'
    });
  }

  try {
    const result = await createBigBlueButtonMeeting({
      baseUrl,
      secret,
      meetingId,
      name: title,
      moderatorPw: 'modpw',
      attendeePw: 'attpw',
      welcome: `Welcome to ${title}.`
    });

    if (!result.success) {
      return res.status(502).json({ success: false, message: 'Unable to create the classroom room.', error: result.parsed?.message || result.responseText });
    }

    return res.json({
      success: true,
      message: 'Virtual classroom is ready.',
      meetingId,
      joinUrl: result.parsed?.joinUrl,
      moderatorPassword: result.parsed?.moderatorPassword,
      attendeePassword: result.parsed?.attendeePassword,
      provider: 'bbb'
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to create the classroom room.', error: error.message });
  }
});

app.post('/api/classroom/alison', authenticateToken, async (req, res) => {
  if (req.user.role !== 'teacher') {
    return res.status(403).json({ success: false, message: 'Only teachers can create Google Classroom courses.' });
  }

  const googleConfigured = isGoogleClassroomConfigured();
  if (!googleConfigured) {
    return res.status(503).json({ success: false, message: 'Google Classroom is not configured for this server.' });
  }

  try {
    const course = await findOrCreateGoogleClassroomCourse({
      name: 'Alison',
      section: 'Full Course',
      description: `Full Alison course created by ${req.user.username}`
    });

    return res.json({
      success: true,
      message: 'Alison full course is ready.',
      classId: course.id,
      joinUrl: buildGoogleClassroomJoinLink(course.id),
      provider: 'google'
    });
  } catch (error) {
    console.error('ALISON_CREATE_ERROR', error);
    return res.status(500).json({ success: false, message: 'Failed to create or locate the Alison course.', error: error.message });
  }
});

app.get('/api/classroom/alison', authenticateToken, async (req, res) => {
  const googleConfigured = isGoogleClassroomConfigured();
  if (!googleConfigured) {
    return res.status(503).json({ success: false, message: 'Google Classroom is not configured for this server.' });
  }

  try {
    const course = await findGoogleClassroomCourse({ name: 'Alison', section: 'Full Course' });
    if (!course) {
      return res.status(404).json({ success: false, message: 'The Alison course has not been created yet. A teacher should create it first.' });
    }

    return res.json({
      success: true,
      message: 'Alison course found.',
      classId: course.id,
      joinUrl: buildGoogleClassroomJoinLink(course.id),
      provider: 'google'
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to locate the Alison course.', error: error.message });
  }
});

app.post('/api/classroom/join', authenticateToken, async (req, res) => {
  if (req.user.role !== 'student') {
    return res.status(403).json({ success: false, message: 'Only students can join a live classroom session.' });
  }

  const { provider = 'bbb', meetingId, classId, fullName = req.user.username } = req.body || {};
  const { baseUrl, secret } = getBigBlueButtonConfig();
  const googleConfigured = isGoogleClassroomConfigured();

  if (provider === 'google') {
    if (!googleConfigured) {
      return res.status(503).json({ success: false, message: 'Google Classroom is not configured for this server.' });
    }

    if (!classId) {
      return res.status(400).json({ success: false, message: 'Please provide a class ID.' });
    }

    try {
      return res.json({
        success: true,
        message: 'Classroom join link is ready.',
        joinUrl: buildGoogleClassroomJoinLink(classId),
        classId,
        provider: 'google'
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: 'Failed to prepare the classroom join link.', error: error.message });
    }
  }

  if (!meetingId) {
    return res.status(400).json({ success: false, message: 'Please provide a meeting ID.' });
  }

  if (!baseUrl || !secret) {
    const fallbackUrl = `/classroom-demo.html?meetingId=${encodeURIComponent(meetingId)}&title=${encodeURIComponent(fullName)}`;
    return res.json({
      success: true,
      message: 'Using the built-in classroom demo room.',
      joinUrl: fallbackUrl,
      meetingId,
      fallbackMode: true,
      provider: 'bbb'
    });
  }

  try {
    const result = await joinBigBlueButtonMeeting({
      baseUrl,
      secret,
      meetingId,
      fullName,
      password: 'attpw'
    });

    if (!result.success) {
      return res.status(502).json({ success: false, message: 'Unable to prepare the join link.', error: result.responseText || result.parsed?.message });
    }

    return res.json({
      success: true,
      message: 'Join link is ready.',
      joinUrl: result.joinUrl,
      meetingId,
      provider: 'bbb'
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to join the classroom room.', error: error.message });
  }
});

app.post('/api/logout', authenticateToken, async (req, res) => {
  try {
    removeActiveUser(req.user.id);
    return res.json({ success: true, message: 'Logged out successfully.' });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Unable to log out.', error: error.message });
  }
});

app.get('/api/profile', authenticateToken, async (req, res) => {
  const { id, username, role } = req.user;
  let data;

  switch (role) {
    case 'student':
      data = {
        welcome: 'Your upcoming classes and recent progress are ready.',
        schedule: ['Mathematics - 10:00 AM', 'English - 12:30 PM', 'Physics - 3:00 PM'],
        progress: '84% course completion',
        department: 'Computer Science',
        certification: 'Google Data Analytics',
        semester: 'Semester 5'
      };
      break;
    case 'teacher':
      data = {
        welcome: 'Here are your current classes and grading tasks.',
        classes: ['Algebra II', 'World History', 'Biology Lab'],
        tasks: 'Grade 24 assignments by end of day',
        department: 'Mathematics',
        certification: 'Teaching Credential',
        semester: 'Spring 2026'
      };
      break;
    case 'admin':
      try {
        const activeUsers = getActiveUsers();
        let totalStudents = 0;
        let totalTeachers = 0;

        if (dbEnabled) {
          const dbPool = await getPool();
          const [[studentResult]] = await dbPool.query("SELECT COUNT(*) as count FROM users WHERE role = 'student'");
          const [[teacherResult]] = await dbPool.query("SELECT COUNT(*) as count FROM users WHERE role = 'teacher'");
          totalStudents = studentResult.count;
          totalTeachers = teacherResult.count;
        } else {
          totalStudents = fallbackUsers.filter(u => u.role === 'student').length;
          totalTeachers = fallbackUsers.filter(u => u.role === 'teacher').length;
        }

        data = {
          welcome: 'Admin dashboard is loaded with system summary and controls.',
          users: totalStudents + totalTeachers,
          activeSessions: activeUsers.length,
          pendingApprovals: 0, // Placeholder
        };
      } catch (error) {
        data = { welcome: 'Could not load admin stats.', users: 0, activeSessions: 0, pendingApprovals: 0 };
      }
      break;
    default:
      data = {
        welcome: 'Welcome to the portal.'
      };
      break;
  }

  return res.json({
    success: true,
    user: { id, username, role, studentId: req.user.studentId || null },
    data
  });
});

app.get('/api/courses', authenticateToken, async (req, res) => {
  try {
    if (!dbEnabled) {
      const courses = demoCourses.map(course => ({
        ...course,
        enrollmentKey: demoEnrollmentKeys.find(key => key.courseId === course.id && key.isActive)?.keyCode || null
      }));
      return res.json({ success: true, courses });
    }

    const dbPool = await getPool();
    const [rows] = await dbPool.query(`
      SELECT c.id, c.title, c.description, c.level, c.instructor, c.teacher_id,
             (SELECT ek.key_code FROM enrollment_keys ek WHERE ek.course_id = c.id AND ek.is_active = 1 ORDER BY ek.created_at DESC LIMIT 1) AS enrollmentKey
      FROM courses c
      ORDER BY c.created_at DESC
    `);
    return res.json({ success: true, courses: rows });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Unable to load courses.', error: error.message });
  }
});

// Teacher course management endpoints
app.post('/api/teacher/courses', authenticateToken, async (req, res) => {
  if (req.user.role !== 'teacher') return res.status(403).json({ success: false, message: 'Only teachers can create courses.' });
  const { title, description = '', level = null } = req.body;
  if (!title) return res.status(400).json({ success: false, message: 'Course title is required.' });

  try {
    if (!dbEnabled) {
      const newCourse = { id: demoCourses.length + 1, title, description, instructor: req.user.username, level, teacherId: req.user.id, createdAt: new Date().toISOString() };
      demoCourses.push(newCourse);
      const keyCode = generateEnrollmentKey();
      demoEnrollmentKeys.push({ id: demoEnrollmentKeys.length + 1, teacherId: req.user.id, keyCode, title, purpose: 'Class', level, courseId: newCourse.id, usedBy: null, usedAt: null, isActive: true });
      return res.json({ success: true, message: 'Course created and enrollment key generated.', course: newCourse, enrollmentKey: { key: keyCode, courseId: newCourse.id } });
    }

    const dbPool = await getPool();
    const connection = await dbPool.getConnection();

    try {
      await connection.beginTransaction();
      const [result] = await connection.query(
        'INSERT INTO courses (title, description, instructor, level, teacher_id) VALUES (?, ?, ?, ?, ?)',
        [title, description, req.user.username, level, req.user.id]
      );
      const courseId = result.insertId;
      const keyCode = generateEnrollmentKey();
      const [keyResult] = await connection.query(
        'INSERT INTO enrollment_keys (teacher_id, key_code, title, purpose, level, course_id, is_active) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [req.user.id, keyCode, title, 'Class', level, courseId, 1]
      );
      await connection.commit();

      return res.json({
        success: true,
        message: 'Course created and enrollment key generated.',
        course: { id: courseId, title, description, instructor: req.user.username, level, teacherId: req.user.id, createdAt: new Date().toISOString() },
        enrollmentKey: { id: keyResult.insertId, key: keyCode, courseId }
      });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Unable to create course.', error: error.message });
  }
});

app.get('/api/teacher/courses', authenticateToken, async (req, res) => {
  if (req.user.role !== 'teacher') return res.status(403).json({ success: false, message: 'Only teachers can view their courses.' });
  try {
    if (!dbEnabled) {
      return res.json({ success: true, courses: demoCourses.filter(c => c.teacherId === req.user.id) });
    }
    const dbPool = await getPool();
    const [rows] = await dbPool.query('SELECT id, title, description, level FROM courses WHERE teacher_id = ? ORDER BY created_at DESC', [req.user.id]);
    return res.json({ success: true, courses: rows });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Unable to load courses.', error: error.message });
  }
});

app.put('/api/teacher/courses/:courseId', authenticateToken, async (req, res) => {
  if (req.user.role !== 'teacher') return res.status(403).json({ success: false, message: 'Only teachers can update courses.' });
  const courseId = Number(req.params.courseId);
  const { title, description = '', level = null } = req.body;
  if (!courseId || !title) return res.status(400).json({ success: false, message: 'Course title is required.' });

  try {
    if (!dbEnabled) {
      const course = demoCourses.find(c => c.id === courseId && c.teacherId === req.user.id);
      if (!course) return res.status(404).json({ success: false, message: 'Course not found.' });
      course.title = title;
      course.description = description;
      course.level = level;
      return res.json({ success: true, message: 'Course updated.', course });
    }

    const dbPool = await getPool();
    const [result] = await dbPool.query(
      'UPDATE courses SET title = ?, description = ?, level = ? WHERE id = ? AND teacher_id = ?',
      [title, description, level, courseId, req.user.id]
    );
    if (result.affectedRows === 0) return res.status(404).json({ success: false, message: 'Course not found.' });
    const [rows] = await dbPool.query('SELECT id, title, description, level FROM courses WHERE id = ? LIMIT 1', [courseId]);
    return res.json({ success: true, message: 'Course updated.', course: rows[0] });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Unable to update course.', error: error.message });
  }
});

app.post('/api/courses/:courseId/resources', authenticateToken, upload.single('resourceFile'), async (req, res) => {
  if (req.user.role !== 'teacher') return res.status(403).json({ success: false, message: 'Only teachers can add course resources.' });
  const courseId = Number(req.params.courseId);
  const { title, description = null, resourceType = null, link = null } = req.body;
  if (!title || (!link && !req.file)) {
    return res.status(400).json({ success: false, message: 'Resource title and either a file or a link are required.' });
  }

  try {
    if (!dbEnabled) {
      const course = demoCourses.find(c => c.id === courseId && c.teacherId === req.user.id);
      if (!course) {
        return res.status(404).json({ success: false, message: 'Course not found.' });
      }
      const resource = {
        id: demoCourseResources.length + 1,
        courseId,
        teacherId: req.user.id,
        title,
        description,
        resourceType,
        link: link || null,
        filePath: req.file ? `/uploads/${req.file.filename}` : null,
        createdAt: new Date().toISOString()
      };
      demoCourseResources.push(resource);
      return res.json({ success: true, message: 'Resource added successfully.', resource });
    }

    const dbPool = await getPool();
    const [courseRows] = await dbPool.query('SELECT teacher_id FROM courses WHERE id = ? LIMIT 1', [courseId]);
    const course = courseRows[0];
    if (!course || course.teacher_id !== req.user.id) {
      return res.status(404).json({ success: false, message: 'Course not found or access denied.' });
    }

    const filePath = req.file ? `/uploads/${req.file.filename}` : null;
    const [result] = await dbPool.query(
      'INSERT INTO course_resources (course_id, teacher_id, title, description, resource_type, link, file_path) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [courseId, req.user.id, title, description, resourceType, link || null, filePath]
    );

    return res.json({ success: true, message: 'Resource added successfully.', resource: { id: result.insertId, courseId, title, description, resourceType, link: link || null, filePath, createdAt: new Date().toISOString() } });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Unable to add course resource.', error: error.message });
  }
});

app.get('/api/courses/:courseId/resources', authenticateToken, async (req, res) => {
  const courseId = Number(req.params.courseId);
  try {
    if (!dbEnabled) {
      const course = demoCourses.find(c => c.id === courseId);
      if (!course) {
        return res.status(404).json({ success: false, message: 'Course not found.' });
      }
      if (req.user.role === 'teacher') {
        if (course.teacherId !== req.user.id) {
          return res.status(403).json({ success: false, message: 'Access denied.' });
        }
      } else if (req.user.role === 'student') {
        const enrolled = demoCourseEnrollments.some(e => e.courseId === courseId && e.studentId === req.user.id);
        if (!enrolled) {
          return res.status(403).json({ success: false, message: 'You must enroll in the course to view its resources.' });
        }
      }
      const resources = demoCourseResources.filter(r => r.courseId === courseId);
      return res.json({ success: true, resources });
    }

    const dbPool = await getPool();
    if (req.user.role === 'teacher') {
      const [courseRows] = await dbPool.query('SELECT teacher_id FROM courses WHERE id = ? LIMIT 1', [courseId]);
      if (!courseRows.length || courseRows[0].teacher_id !== req.user.id) {
        return res.status(403).json({ success: false, message: 'Access denied.' });
      }
    } else if (req.user.role === 'student') {
      const [enrollmentRows] = await dbPool.query('SELECT id FROM course_enrollments WHERE course_id = ? AND user_id = ? LIMIT 1', [courseId, req.user.id]);
      if (!enrollmentRows.length) {
        return res.status(403).json({ success: false, message: 'You must enroll in the course to view its resources.' });
      }
    }

    const [resources] = await dbPool.query(
      'SELECT id, course_id AS courseId, title, description, resource_type AS resourceType, link, file_path AS filePath, created_at AS createdAt FROM course_resources WHERE course_id = ? ORDER BY created_at DESC',
      [courseId]
    );
    return res.json({ success: true, resources });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Unable to load course resources.', error: error.message });
  }
});

app.get('/api/student/courses', authenticateToken, async (req, res) => {
  if (req.user.role !== 'student') return res.status(403).json({ success: false, message: 'Only students can view their enrolled courses.' });
  try {
    if (!dbEnabled) {
      const enrolledCourseIds = demoCourseEnrollments
        .filter(e => e.studentId === req.user.id)
        .map(e => e.courseId);
      const courses = demoCourses
        .filter(course => enrolledCourseIds.includes(course.id))
        .map(course => ({
          ...course,
          enrollmentKey: null
        }));
      return res.json({ success: true, courses });
    }

    const dbPool = await getPool();
    const [rows] = await dbPool.query(`
      SELECT c.id, c.title, c.description, c.level, c.instructor, c.teacher_id
      FROM courses c
      JOIN course_enrollments e ON e.course_id = c.id
      WHERE e.user_id = ?
      ORDER BY c.created_at DESC
    `, [req.user.id]);

    return res.json({ success: true, courses: rows });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Unable to load your enrolled courses.', error: error.message });
  }
});

app.get('/api/student/resources', authenticateToken, async (req, res) => {
  if (req.user.role !== 'student') return res.status(403).json({ success: false, message: 'Only students can view their course resources.' });
  try {
    if (!dbEnabled) {
      const enrollments = demoCourseEnrollments.filter(e => e.studentId === req.user.id);
      const enrolledCourseIds = enrollments.map(e => e.courseId);
      const resources = demoCourseResources
        .filter(r => enrolledCourseIds.includes(r.courseId))
        .map(r => ({
          ...r,
          url: r.filePath || r.link
        }));
      return res.json({ success: true, resources });
    }

    const dbPool = await getPool();
    const [resources] = await dbPool.query(`
      SELECT r.id, r.course_id AS courseId, c.title AS courseTitle, r.title, r.description, r.resource_type AS resourceType,
             r.link, r.file_path AS filePath, r.created_at AS createdAt
      FROM course_resources r
      JOIN course_enrollments e ON e.course_id = r.course_id
      JOIN courses c ON c.id = r.course_id
      WHERE e.user_id = ?
      ORDER BY c.title, r.created_at DESC
    `, [req.user.id]);

    return res.json({ success: true, resources });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Unable to load your course resources.', error: error.message });
  }
});

// Admin Portal Endpoints
app.get('/api/admin/stats', authenticateToken, isAdmin, async (req, res) => {
  try {
    const activeUsers = getActiveUsers();
    const activeStudents = activeUsers.filter(user => user.role === 'student').length;
    const activeTeachers = activeUsers.filter(user => user.role === 'teacher').length;

    if (!dbEnabled) {
      const students = fallbackUsers.filter(u => u.role === 'student').length;
      const teachers = fallbackUsers.filter(u => u.role === 'teacher').length;
      return res.json({
        success: true,
        stats: {
          totalStudents: students,
          totalTeachers: teachers,
          activeStudents,
          activeTeachers,
          activeUsers: activeStudents + activeTeachers
        }
      });
    }

    const dbPool = await getPool();
    const [[studentResult]] = await dbPool.query("SELECT COUNT(*) as count FROM users WHERE role = 'student'");
    const [[teacherResult]] = await dbPool.query("SELECT COUNT(*) as count FROM users WHERE role = 'teacher'");

    res.json({
      success: true,
      stats: {
        totalStudents: studentResult.count,
        totalTeachers: teacherResult.count,
        activeStudents,
        activeTeachers,
        activeUsers: activeStudents + activeTeachers
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to get stats.', error: error.message });
  }
});

app.get('/api/admin/active-users', authenticateToken, isAdmin, async (req, res) => {
  try {
    const activeUsers = getActiveUsers().map(user => ({
      id: user.id,
      username: user.username,
      role: user.role,
      fullName: user.fullName,
      studentId: user.studentId,
      lastSeen: new Date(user.lastSeen).toISOString()
    }));

    res.json({ success: true, users: activeUsers });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to get active users.', error: error.message });
  }
});

app.get('/api/admin/users', authenticateToken, isAdmin, async (req, res) => {
  const { role } = req.query;
  if (role && !['student', 'teacher', 'admin'].includes(role)) {
    return res.status(400).json({ success: false, message: 'A valid role is required.' });
  }

  try {
    if (!dbEnabled) {
      const users = fallbackUsers
        .filter(u => !role || u.role === role)
        .map(({ passwordHash, ...user }) => user);
      return res.json({ success: true, users });
    }

    const dbPool = await getPool();
    const query = role
      ? 'SELECT id, username, full_name, role, index_number, student_id, last_login, created_at FROM users WHERE role = ? ORDER BY created_at DESC'
      : 'SELECT id, username, full_name, role, index_number, student_id, last_login, created_at FROM users ORDER BY created_at DESC';
    const params = role ? [role] : [];
    const [users] = await dbPool.query(query, params);
    res.json({ success: true, users });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to get users.', error: error.message });
  }
});

app.put('/api/admin/users/:id', authenticateToken, isAdmin, async (req, res) => {
  const { id } = req.params;
  const { username, password, full_name, index_number } = req.body;

  if (!username && !password && typeof full_name === 'undefined' && typeof index_number === 'undefined') {
    return res.status(400).json({ success: false, message: 'At least one field must be provided.' });
  }

  try {
    const updates = [];
    const params = [];

    if (typeof username === 'string' && username.trim()) {
      updates.push('username = ?');
      params.push(username.trim());
    }
    if (typeof full_name === 'string') {
      updates.push('full_name = ?');
      params.push(full_name.trim() || null);
    }
    if (typeof index_number === 'string') {
      updates.push('index_number = ?');
      params.push(index_number.trim() || null);
    }
    if (password) {
      updates.push('password = ?');
      params.push(await bcrypt.hash(password, 10));
    }

    if (!updates.length) {
      return res.status(400).json({ success: false, message: 'No updates were provided.' });
    }

    const dbPool = await getPool();
    const [existingRows] = await dbPool.query('SELECT role FROM users WHERE id = ? LIMIT 1', [id]);
    const existingUser = existingRows[0];

    if (existingUser?.role === 'student' && typeof index_number === 'string' && index_number.trim()) {
      const studentId = await generateStudentId(index_number.trim(), dbPool);
      updates.push('student_id = ?');
      params.push(studentId);
    }

    const query = `UPDATE users SET ${updates.join(', ')} WHERE id = ?`;
    params.push(id);
    const [result] = await dbPool.query(query, params);

    if (result.affectedRows === 0) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    res.json({ success: true, message: 'User updated successfully.' });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ success: false, message: 'Username already exists.' });
    }
    res.status(500).json({ success: false, message: 'Failed to update user.', error: error.message });
  }
});

app.post('/api/admin/users/:id/reset-password', authenticateToken, isAdmin, async (req, res) => {
  const { id } = req.params;
  const { password } = req.body;

  if (typeof password !== 'string' || password.length < 6) {
    return res.status(400).json({ success: false, message: 'Password must be at least 6 characters long.' });
  }

  try {
    if (!dbEnabled) {
      const user = fallbackUsers.find(u => String(u.id) === String(id));
      if (!user) {
        return res.status(404).json({ success: false, message: 'User not found.' });
      }
      user.passwordHash = await bcrypt.hash(password, 10);
      return res.json({ success: true, message: 'Password reset successfully.' });
    }

    const dbPool = await getPool();
    const hashed = await bcrypt.hash(password, 10);
    const [result] = await dbPool.query('UPDATE users SET password = ? WHERE id = ?', [hashed, id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }
    res.json({ success: true, message: 'Password reset successfully.' });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to reset password.', error: error.message });
  }
});

app.delete('/api/admin/users/:id', authenticateToken, isAdmin, async (req, res) => {
  const { id } = req.params;
  if (String(req.user.id) === String(id)) {
    return res.status(400).json({ success: false, message: 'You cannot remove your own account while signed in.' });
  }

  try {
    if (!dbEnabled) {
      const index = fallbackUsers.findIndex(u => String(u.id) === String(id));
      if (index === -1) {
        return res.status(404).json({ success: false, message: 'User not found.' });
      }
      fallbackUsers.splice(index, 1);
      activeSessions.delete(String(id));
      return res.json({ success: true, message: 'User removed successfully.' });
    }

    const dbPool = await getPool();
    const [result] = await dbPool.query('DELETE FROM users WHERE id = ?', [id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }
    activeSessions.delete(String(id));
    res.json({ success: true, message: 'User removed successfully.' });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to remove user.', error: error.message });
  }
});

app.get('/api/admin/credentials', authenticateToken, isAdmin, async (req, res) => {
  try {
    const activeUsers = getActiveUsers().map(user => ({
      id: user.id,
      username: user.username,
      role: user.role,
      fullName: user.fullName,
      studentId: user.studentId,
      lastSeen: new Date(user.lastSeen).toISOString()
    }));
    res.json({ success: true, credentials: activeUsers });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to get active credentials.', error: error.message });
  }
});

app.get('/api/admin/courses', authenticateToken, isAdmin, async (req, res) => {
  try {
    if (!dbEnabled) {
      return res.json({ success: true, courses: demoCourses });
    }
    const dbPool = await getPool();
    const [courses] = await dbPool.query('SELECT id, title, description, instructor, created_at AS createdAt FROM courses ORDER BY created_at DESC');
    res.json({ success: true, courses });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to load courses.', error: error.message });
  }
});

app.post('/api/admin/courses', authenticateToken, isAdmin, async (req, res) => {
  const { title, description, instructor } = req.body;
  if (!title || !description) {
    return res.status(400).json({ success: false, message: 'Course title and description are required.' });
  }

  try {
    if (!dbEnabled) {
      const newCourse = { id: demoCourses.length + 1, title, description, instructor: instructor || null, createdAt: new Date().toISOString() };
      demoCourses.unshift(newCourse);
      return res.json({ success: true, message: 'Course added successfully.', course: newCourse });
    }

    const dbPool = await getPool();
    const [result] = await dbPool.query('INSERT INTO courses (title, description, instructor) VALUES (?, ?, ?)', [title, description, instructor || null]);
    res.json({ success: true, message: 'Course added successfully.', course: { id: result.insertId, title, description, instructor: instructor || null } });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to add course.', error: error.message });
  }
});

app.get('/api/admin/library', authenticateToken, isAdmin, async (req, res) => {
  try {
    if (!dbEnabled) {
      return res.json({ success: true, books: demoLibraryBooks });
    }
    const dbPool = await getPool();
    const [books] = await dbPool.query('SELECT id, title, author, subject, description, link, created_at AS createdAt FROM library_books ORDER BY created_at DESC');
    res.json({ success: true, books });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to load library books.', error: error.message });
  }
});

app.post('/api/admin/library', authenticateToken, isAdmin, async (req, res) => {
  const { title, author, subject, description, link } = req.body;
  if (!title || !author) {
    return res.status(400).json({ success: false, message: 'Book title and author are required.' });
  }

  try {
    if (!dbEnabled) {
      const newBook = { id: demoLibraryBooks.length + 1, title, author, subject: subject || null, description: description || null, link: link || null, createdAt: new Date().toISOString() };
      demoLibraryBooks.unshift(newBook);
      return res.json({ success: true, message: 'Library book added successfully.', book: newBook });
    }

    const dbPool = await getPool();
    const [result] = await dbPool.query('INSERT INTO library_books (title, author, subject, description, link) VALUES (?, ?, ?, ?, ?)', [title, author, subject || null, description || null, link || null]);
    res.json({ success: true, message: 'Library book added successfully.', book: { id: result.insertId, title, author, subject: subject || null, description: description || null, link: link || null } });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to add library book.', error: error.message });
  }
});

app.get('/api/library', authenticateToken, async (req, res) => {
  try {
    if (!dbEnabled) {
      return res.json({ success: true, books: demoLibraryBooks });
    }
    const dbPool = await getPool();
    const [books] = await dbPool.query('SELECT id, title, author, subject, description, link, created_at AS createdAt FROM library_books ORDER BY created_at DESC');
    res.json({ success: true, books });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to load library books.', error: error.message });
  }
});

app.get('/api/library/search', authenticateToken, async (req, res) => {
  const query = (req.query.q || '').trim();
  if (!query) {
    return res.status(400).json({ success: false, message: 'Search query is required.' });
  }

  try {
    const openLibraryUrl = `https://openlibrary.org/search.json?q=${encodeURIComponent(query)}&limit=12`;
    const response = await fetch(openLibraryUrl);
    if (!response.ok) {
      return res.status(502).json({ success: false, message: 'Open Library search failed.' });
    }

    const data = await response.json();
    const books = (data.docs || []).map(doc => {
      const isbn = doc.isbn?.[0] || null;
      const coverId = doc.cover_i || null;
      const cover = coverId
        ? `https://covers.openlibrary.org/b/id/${coverId}-M.jpg`
        : isbn
        ? `https://covers.openlibrary.org/b/isbn/${isbn}-M.jpg`
        : null;

      return {
        title: doc.title,
        author: doc.author_name?.[0] || 'Unknown author',
        year: doc.first_publish_year || null,
        publisher: doc.publisher?.[0] || null,
        link: doc.key ? `https://openlibrary.org${doc.key}` : null,
        isbn,
        cover
      };
    });

    res.json({ success: true, books });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Unable to search Open Library.', error: error.message });
  }
});

app.post('/api/quizzes', authenticateToken, async (req, res) => {
  if (req.user.role !== 'teacher') {
    return res.status(403).json({ success: false, message: 'Only teachers can create quizzes.' });
  }

  const { title, questions, courseId } = req.body;
  const userId = req.user.id;

  if (!title || !Array.isArray(questions) || questions.length === 0) {
    return res.status(400).json({ success: false, message: 'Quiz title and questions are required.' });
  }
  if (!courseId) {
    return res.status(400).json({ success: false, message: 'A course must be selected for the quiz.' });
  }

  try {
    if (!dbEnabled) {
      const course = demoCourses.find(c => c.id === Number(courseId) && c.teacherId === req.user.id);
      if (!course) {
        return res.status(404).json({ success: false, message: 'Course not found or access denied.' });
      }
      const quizId = demoQuizzes.length + 1;
      demoQuizzes.push({ id: quizId, title, courseId: Number(courseId), createdBy: userId, createdAt: new Date().toISOString(), questions });
      return res.json({ success: true, message: 'Quiz saved in demo mode.', quizId });
    }

    const dbPool = await getPool();
    const [courseRows] = await dbPool.query('SELECT id FROM courses WHERE id = ? AND teacher_id = ? LIMIT 1', [courseId, userId]);
    if (!courseRows.length) {
      return res.status(404).json({ success: false, message: 'Course not found or access denied.' });
    }

    const [result] = await dbPool.query(
      'INSERT INTO quizzes (title, created_by, course_id) VALUES (?, ?, ?)',
      [title, userId, courseId]
    );

    const quizId = result.insertId;
    const questionEntries = questions.map(q => [quizId, q.question, JSON.stringify(q.options || []), q.answer]);
    await dbPool.query(
      'INSERT INTO quiz_questions (quiz_id, question, options, answer) VALUES ?', [questionEntries]
    );

    return res.json({ success: true, message: 'Quiz saved successfully.', quizId });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to save quiz.', error: error.message });
  }
});

app.get('/api/quizzes', authenticateToken, async (req, res) => {
  try {
    if (!dbEnabled) {
      if (req.user.role === 'teacher') {
        const quizzes = demoQuizzes.filter(q => q.createdBy === req.user.id).map(q => ({
          id: q.id,
          title: q.title,
          courseId: q.courseId,
          courseTitle: demoCourses.find(c => c.id === q.courseId)?.title || 'Unknown course'
        }));
        return res.json({ success: true, quizzes });
      }
      if (req.user.role === 'student') {
        const enrolledCourseIds = demoCourseEnrollments.filter(e => e.studentId === req.user.id).map(e => e.courseId);
        const quizzes = demoQuizzes.filter(q => enrolledCourseIds.includes(q.courseId)).map(q => ({
          id: q.id,
          title: q.title,
          courseId: q.courseId,
          courseTitle: demoCourses.find(c => c.id === q.courseId)?.title || 'Unknown course'
        }));
        return res.json({ success: true, quizzes });
      }
      return res.json({ success: true, quizzes: [] });
    }

    const dbPool = await getPool();
    if (req.user.role === 'teacher') {
      const [rows] = await dbPool.query(`
        SELECT q.id, q.title, q.course_id AS courseId, c.title AS courseTitle, c.level
        FROM quizzes q
        JOIN courses c ON q.course_id = c.id
        WHERE q.created_by = ?
        ORDER BY q.created_at DESC
      `, [req.user.id]);
      return res.json({ success: true, quizzes: rows });
    }

    if (req.user.role === 'student') {
      const [rows] = await dbPool.query(`
        SELECT q.id, q.title, q.course_id AS courseId, c.title AS courseTitle, c.level
        FROM quizzes q
        JOIN courses c ON q.course_id = c.id
        JOIN course_enrollments e ON e.course_id = c.id
        WHERE e.user_id = ?
        ORDER BY q.created_at DESC
      `, [req.user.id]);
      return res.json({ success: true, quizzes: rows });
    }

    return res.json({ success: true, quizzes: [] });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to load quizzes.', error: error.message });
  }
});

app.get('/api/quizzes/:quizId/questions', authenticateToken, async (req, res) => {
  try {
    const quizId = Number(req.params.quizId);
    if (Number.isNaN(quizId)) {
      return res.status(400).json({ success: false, message: 'Invalid quiz ID.' });
    }

    if (!dbEnabled) {
      const quiz = demoQuizzes.find(q => q.id === quizId);
      if (!quiz) {
        return res.status(404).json({ success: false, message: 'Quiz not found.' });
      }
      if (req.user.role === 'student') {
        const enrolled = demoCourseEnrollments.some(e => e.studentId === req.user.id && e.courseId === quiz.courseId);
        if (!enrolled) {
          return res.status(403).json({ success: false, message: 'You must enroll in the course before taking this quiz.' });
        }
      }
      if (req.user.role === 'teacher') {
        const course = demoCourses.find(c => c.id === quiz.courseId && c.teacherId === req.user.id);
        if (!course) {
          return res.status(403).json({ success: false, message: 'Access denied to this quiz.' });
        }
      }
      return res.json({ success: true, questions: quiz.questions });
    }

    const dbPool = await getPool();
    const [quizRows] = await dbPool.query(
      'SELECT q.course_id, c.teacher_id FROM quizzes q JOIN courses c ON q.course_id = c.id WHERE q.id = ? LIMIT 1',
      [quizId]
    );
    if (!quizRows.length) {
      return res.status(404).json({ success: false, message: 'Quiz not found.' });
    }

    const quizData = quizRows[0];
    if (req.user.role === 'student') {
      const [enrollmentRows] = await dbPool.query(
        'SELECT id FROM course_enrollments WHERE course_id = ? AND user_id = ? LIMIT 1',
        [quizData.course_id, req.user.id]
      );
      if (!enrollmentRows.length) {
        return res.status(403).json({ success: false, message: 'You must enroll in the course before taking this quiz.' });
      }
    }
    if (req.user.role === 'teacher' && quizData.teacher_id !== req.user.id) {
      return res.status(403).json({ success: false, message: 'Access denied to this quiz.' });
    }

    const [rows] = await dbPool.query(
      'SELECT id, question, options, answer FROM quiz_questions WHERE quiz_id = ?',
      [quizId]
    );

    return res.json({ success: true, questions: rows });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to load quiz questions.', error: error.message });
  }
});

app.post('/api/quizzes/:quizId/submit', authenticateToken, async (req, res) => {
  const userId = req.user.id;
  const { score, total } = req.body;

  if (typeof score !== 'number' || typeof total !== 'number') {
    return res.status(400).json({ success: false, message: 'Score and total are required.' });
  }

  try {
    if (!dbEnabled) {
      demoSubmissions.push({
        id: demoSubmissions.length + 1,
        quizId: Number(req.params.quizId),
        userId,
        score,
        total,
        feedback: null,
        evaluatorId: null,
        evaluatedAt: null,
        submittedAt: new Date().toISOString()
      });
      return res.json({ success: true, message: 'Submission stored in demo mode.' });
    }

    const dbPool = await getPool();
    await dbPool.query(
      'INSERT INTO quiz_submissions (quiz_id, user_id, score, total) VALUES (?, ?, ?, ?)',
      [req.params.quizId, userId, score, total]
    );

    return res.json({ success: true, message: 'Quiz submitted successfully.' });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to save quiz submission.', error: error.message });
  }
});

app.get('/api/admin/scores', authenticateToken, async (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Admin access required.' });
  }

  try {
    if (!dbEnabled) {
      const submissions = demoSubmissions.map(sub => {
        const user = fallbackUsers.find(u => u.id === sub.userId) || { username: 'Unknown' };
        return {
          id: sub.id,
          student: user.username,
          quizId: sub.quizId,
          score: sub.score,
          total: sub.total,
          grade: sub.total ? `${Math.round((sub.score / sub.total) * 100)}%` : 'N/A',
          submittedAt: sub.submittedAt
        };
      });
      return res.json({ success: true, scores: submissions });
    }

    const dbPool = await getPool();
    const [rows] = await dbPool.query(`
      SELECT qs.id, u.username AS student, qs.quiz_id AS quizId, qs.score, qs.total,
             CASE
               WHEN qs.total > 0 THEN CONCAT(ROUND((qs.score / qs.total) * 100), '%')
               ELSE 'N/A'
             END AS grade,
             qs.submitted_at AS submittedAt
      FROM quiz_submissions qs
      JOIN users u ON qs.user_id = u.id
      ORDER BY qs.submitted_at DESC
    `);

    return res.json({ success: true, scores: rows });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to load scores.', error: error.message });
  }
});

app.get('/api/submissions', authenticateToken, async (req, res) => {
  if (req.user.role !== 'teacher') {
    return res.status(403).json({ success: false, message: 'Teacher access required.' });
  }

  try {
    if (!dbEnabled) {
      const submissions = demoSubmissions.map(sub => {
        const user = fallbackUsers.find(u => u.id === sub.userId) || { username: 'Unknown' };
        return {
          id: sub.id,
          quizId: sub.quizId,
          student: user.username,
          score: sub.score,
          total: sub.total,
          feedback: sub.feedback,
          evaluatedAt: sub.evaluatedAt,
          submittedAt: sub.submittedAt
        };
      });
      return res.json({ success: true, submissions });
    }

    const dbPool = await getPool();
    const [rows] = await dbPool.query(`
      SELECT qs.id, qs.quiz_id AS quizId, qs.score, qs.total, qs.feedback, qs.evaluated_at AS evaluatedAt,
             qs.submitted_at AS submittedAt, u.username AS student
      FROM quiz_submissions qs
      JOIN users u ON qs.user_id = u.id
      ORDER BY qs.submitted_at DESC
    `);

    return res.json({ success: true, submissions: rows });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to load submissions.', error: error.message });
  }
});

app.post('/api/submissions/:submissionId/feedback', authenticateToken, async (req, res) => {
  if (req.user.role !== 'teacher') {
    return res.status(403).json({ success: false, message: 'Teacher access required.' });
  }

  const { feedback } = req.body;
  if (typeof feedback !== 'string' || !feedback.trim()) {
    return res.status(400).json({ success: false, message: 'Feedback text is required.' });
  }

  try {
    if (!dbEnabled) {
      const submission = demoSubmissions.find(sub => sub.id === Number(req.params.submissionId));
      if (!submission) {
        return res.status(404).json({ success: false, message: 'Submission not found.' });
      }
      submission.feedback = feedback;
      submission.evaluatorId = req.user.id;
      submission.evaluatedAt = new Date().toISOString();
      return res.json({ success: true, message: 'Feedback saved in demo mode.' });
    }

    const dbPool = await getPool();
    await dbPool.query(
      'UPDATE quiz_submissions SET feedback = ?, evaluator_id = ?, evaluated_at = NOW() WHERE id = ?',
      [feedback, req.user.id, req.params.submissionId]
    );
    return res.json({ success: true, message: 'Feedback saved successfully.' });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to save feedback.', error: error.message });
  }
});

app.get('/api/my-submissions', authenticateToken, async (req, res) => {
  if (req.user.role !== 'student') {
    return res.status(403).json({ success: false, message: 'Student access required.' });
  }

  try {
    if (!dbEnabled) {
      const submissions = demoSubmissions
        .filter(sub => sub.userId === req.user.id)
        .map(sub => ({
          id: sub.id,
          quizId: sub.quizId,
          score: sub.score,
          total: sub.total,
          feedback: sub.feedback,
          evaluatedAt: sub.evaluatedAt,
          submittedAt: sub.submittedAt
        }));
      return res.json({ success: true, submissions });
    }

    const dbPool = await getPool();
    const [rows] = await dbPool.query(`
      SELECT qs.id, qs.quiz_id AS quizId, qs.score, qs.total, qs.feedback, qs.evaluated_at AS evaluatedAt,
             qs.submitted_at AS submittedAt
      FROM quiz_submissions qs
      WHERE qs.user_id = ?
      ORDER BY qs.submitted_at DESC
    `, [req.user.id]);

    return res.json({ success: true, submissions: rows });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to load your submissions.', error: error.message });
  }
});

app.get('/api/notifications', authenticateToken, async (req, res) => {
  const target = (req.query.target || req.user.role).toString().toLowerCase();
  if (!['student', 'teacher'].includes(target)) {
    return res.status(400).json({ success: false, message: 'Notification target must be student or teacher.' });
  }

  if (req.user.role === 'student' && target !== 'student') {
    return res.status(403).json({ success: false, message: 'Students may only view their own notifications.' });
  }

  try {
    if (!dbEnabled) {
      const notifications = demoNotifications.filter(item => item.target === target);
      return res.json({ success: true, notifications });
    }

    const dbPool = await getPool();
    const [rows] = await dbPool.query(
      'SELECT id, target, title, message, created_by AS createdBy, created_by_role AS createdByRole, created_at AS createdAt, updated_at AS updatedAt FROM notifications WHERE target = ? ORDER BY updated_at DESC',
      [target]
    );
    return res.json({ success: true, notifications: rows });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Unable to load notifications.', error: error.message });
  }
});

app.post('/api/notifications', authenticateToken, async (req, res) => {
  const { target, notifications } = req.body || {};
  if (!['student', 'teacher'].includes(target)) {
    return res.status(400).json({ success: false, message: 'Notification target must be student or teacher.' });
  }

  if (!Array.isArray(notifications)) {
    return res.status(400).json({ success: false, message: 'Notifications must be an array.' });
  }

  if (req.user.role === 'student') {
    return res.status(403).json({ success: false, message: 'Students cannot update notification dashboards.' });
  }

  if (req.user.role === 'teacher' && target !== 'student') {
    return res.status(403).json({ success: false, message: 'Teachers may only update student notifications.' });
  }

  try {
    const validNotifications = notifications
      .filter(item => item && (item.title || item.message))
      .map((item, index) => ({
        title: String(item.title || '').trim(),
        message: String(item.message || '').trim()
      }));

    if (!validNotifications.length) {
      return res.status(400).json({ success: false, message: 'Please provide at least one notification with a title or message.' });
    }

    if (!dbEnabled) {
      demoNotifications = demoNotifications.filter(item => item.target !== target);
      let nextId = demoNotifications.reduce((maxId, item) => Math.max(maxId, item.id), 0) + 1;
      validNotifications.forEach((item) => {
        demoNotifications.push({
          id: nextId++,
          target,
          title: item.title,
          message: item.message,
          createdBy: req.user.id,
          createdByRole: req.user.role
        });
      });
      return res.json({ success: true, message: 'Notifications updated.', notifications: demoNotifications.filter(item => item.target === target) });
    }

    const dbPool = await getPool();
    await dbPool.query('DELETE FROM notifications WHERE target = ?', [target]);
    for (const item of validNotifications) {
      await dbPool.query(
        'INSERT INTO notifications (target, title, message, created_by, created_by_role) VALUES (?, ?, ?, ?, ?)',
        [target, item.title, item.message, req.user.id, req.user.role]
      );
    }

    const [rows] = await dbPool.query(
      'SELECT id, target, title, message, created_by AS createdBy, created_by_role AS createdByRole, created_at AS createdAt, updated_at AS updatedAt FROM notifications WHERE target = ? ORDER BY updated_at DESC',
      [target]
    );
    return res.json({ success: true, message: 'Notifications updated.', notifications: rows });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Unable to save notifications.', error: error.message });
  }
});

app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ success: false, message: 'API endpoint not found.' });
  }
  res.sendFile(path.join(__dirname, 'index.html'));
});

(async () => {
  await initializeDatabase();
  const server = app.listen(PORT, '0.0.0.0', () => {
    const address = server.address();
    const actualPort = typeof address === 'object' && address ? address.port : PORT;
    console.log(`Server running on http://localhost:${actualPort}`);
    if (!dbEnabled) {
      console.log('Using demo login mode. Default credentials: admin/admin123, teacher/teacher123, student/student123');
    }
  });
})();
