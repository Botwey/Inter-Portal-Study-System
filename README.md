# Study System Documentation

Study System is a full-stack learning portal built with Node.js, Express, MySQL, and vanilla HTML/CSS/JavaScript. It provides role-based access for students, teachers, and administrators, and supports classroom activities, course management, quizzes, library resources, notifications, and integrations with Google Classroom, Moodle, and BigBlueButton.

## 1. Project Overview

This application is designed to function as a lightweight educational platform where:

- Students can log in, view course materials, join classes, take quizzes, and access resources.
- Teachers can create courses, distribute enrollment keys, upload resources, evaluate submissions, and run classroom sessions.
- Administrators can manage users, monitor platform activity, publish library materials, and configure integrations.

The system is implemented as a single Express server with a static frontend served from the project root.

## 2. Main Features

### Authentication and access control
- Secure login with JWT-based sessions
- Role-aware dashboards for student, teacher, and admin users
- Registration flow for students and teachers
- Fallback demo accounts for local testing

### Course and learning management
- Course catalog and enrollments
- Teacher-created courses and resource uploads
- Enrollment keys for controlled access
- Student resource browsing

### Assessments and feedback
- Quiz creation and question storage
- Quiz submission handling
- Submission review and feedback workflow

### Communication and collaboration
- Notifications for students and teachers
- Chatbot support for study and portal guidance
- Classroom integration features for meetings and course creation

### External integrations
- Google Classroom API integration for course and announcement management
- Moodle course listing integration
- BigBlueButton meeting creation and join links

## 3. Technology Stack

- Runtime: Node.js
- Server framework: Express
- Authentication: JSON Web Tokens and bcrypt
- Database: MySQL (optional; the app can fall back to demo mode)
- Frontend: HTML, CSS, JavaScript
- File handling: Multer
- API clients: Google APIs, Moodle REST, and BigBlueButton

## 4. Project Structure

- [server.js](server.js) — Main Express application and API routes
- [index.html](index.html) — Login page
- [signup.html](signup.html) — Account registration page
- [JS/script.js](JS/script.js) — Frontend logic and dashboard rendering
- [CSS/styles.css](CSS/styles.css) — Styling for the portal
- [utils/bbb.js](utils/bbb.js) — BigBlueButton helpers
- [utils/googleClassroom.js](utils/googleClassroom.js) — Google Classroom integration helpers
- [utils/moodle.js](utils/moodle.js) — Moodle API helpers
- [uploads/](uploads/) — Uploaded course resources
- [Portals/](Portals/) — Additional portal assets

## 5. Prerequisites

Install the following before running the project:

- Node.js 18 or newer
- npm
- MySQL (recommended for full persistence)
- Optional: Google Workspace service account credentials for Google Classroom
- Optional: Moodle access token and URL for Moodle integration
- Optional: BigBlueButton server URL and shared secret

## 6. Installation

1. Clone the repository:

   ```bash
   git clone <repository-url>
   cd "Study System"
   ```

2. Install dependencies:

   ```bash
   npm install
   ```

3. Create a configuration file:

   Create a file named .env in the project root with the following structure:

   ```env
   PORT=3000

   DB_HOST=localhost
   DB_USER=root
   DB_PASSWORD=your_password
   DB_NAME=study_system

   JWT_SECRET=change-this-secret

   GOOGLE_APPLICATION_CREDENTIALS=C:\path\to\service-account.json
   GOOGLE_IMPERSONATED_USER_EMAIL=admin@yourdomain.com
   GOOGLE_SERVICE_ACCOUNT_KEY={"client_email":"...","private_key":"..."}

   MOODLE_URL=https://your-moodle-site.example.com
   MOODLE_TOKEN=your-moodle-token

   BBB_SERVER_BASE_URL=https://your-bbb-server.example.com/bigbluebutton/api
   BBB_SHARED_SECRET=your-shared-secret
   ```

4. Create the database:

   If MySQL is available, the server will create the required tables automatically on startup.

## 7. Running the Application

Start the server with:

```bash
npm start
```

Then open:

```text
http://localhost:3000
```

If MySQL is not configured correctly, the application will continue in demo mode and use in-memory data.

## 8. Default Demo Credentials

The server includes fallback demo accounts for local testing:

- Admin: username = Ishmeal, password = Ishmeal13
- Teacher: username = teacher, password = teacher123
- Student: username = student, password = student123

These should be changed or disabled before deploying to production.

## 9. Main API Endpoints

The backend exposes several REST-style APIs through [server.js](server.js):

### Authentication
- POST /api/register — create a student or teacher account
- POST /api/login — authenticate a user
- GET /api/profile — return the current authenticated user profile

### Classroom and enrollment
- POST /api/enrollment-keys — create an enrollment key
- GET /api/enrollment-keys — list enrollment keys
- POST /api/enroll — enroll a student using a key

### Google Classroom
- GET /api/classroom/config — inspect Classroom configuration status
- GET /api/classroom/courses — list Classroom courses
- POST /api/classroom/courses/:courseId/topics — create a topic
- POST /api/classroom/courses/:courseId/announcements — create an announcement
- POST /api/classroom/alison — create or manage the Alison course flow
- POST /api/classroom/join — create or retrieve a join link

### Courses and resources
- GET /api/courses — list available courses
- POST /api/teacher/courses — create a teacher course
- POST /api/courses/:courseId/resources — upload a course resource
- GET /api/courses/:courseId/resources — fetch resources for a course

### Quizzes and submissions
- POST /api/quizzes — create a quiz
- GET /api/quizzes — list quizzes
- GET /api/quizzes/:quizId/questions — fetch quiz questions
- POST /api/quizzes/:quizId/submit — submit answers
- GET /api/submissions — view submissions
- POST /api/submissions/:submissionId/feedback — provide feedback

### Notifications and admin
- GET /api/notifications — fetch notifications
- POST /api/notifications — create a notification
- GET /api/admin/stats — get dashboard statistics
- GET /api/admin/users — manage users

## 10. Integration Guide

### Google Classroom
To enable Google Classroom features:

1. Create a Google Cloud project.
2. Enable the Classroom API.
3. Create a service account or use a service account JSON key.
4. Set GOOGLE_APPLICATION_CREDENTIALS or GOOGLE_SERVICE_ACCOUNT_KEY.
5. Set GOOGLE_IMPERSONATED_USER_EMAIL to a Google Workspace user account.

### Moodle
To enable Moodle content sync:

1. Obtain a Moodle web service token.
2. Configure MOODLE_URL and MOODLE_TOKEN.
3. The system will request courses using the Moodle REST endpoint.

### BigBlueButton
To enable live classroom meetings:

1. Deploy or connect to a BigBlueButton server.
2. Set BBB_SERVER_BASE_URL and BBB_SHARED_SECRET.
3. Use the classroom meeting endpoints to create or join sessions.

## 11. Frontend Workflow

The frontend is served directly by the Express app. The main user journey is:

1. Visit the login page.
2. Sign in with a student, teacher, or admin role.
3. Access the role-specific dashboard.
4. Use navigation to open quizzes, resources, notifications, library content, or classroom tools.

## 12. Troubleshooting

### App starts but login fails
- Confirm the correct role (student, teacher, or admin)
- Check the username and password
- If using MySQL, confirm the database is running and the credentials are correct

### Database connection issues
- The app will fall back to demo mode if the database cannot be initialized
- Verify DB_HOST, DB_USER, DB_PASSWORD, and DB_NAME in .env

### Classroom integrations are unavailable
- Confirm that the required environment variables are set
- Verify Google Workspace impersonation settings for Classroom
- Check Moodle token validity and endpoint access

### File uploads fail
- Ensure the uploads directory exists and is writable
- Check that the server has permission to write files

## 13. Security Notes

- Change the default JWT secret before deploying.
- Replace the demo credentials in production.
- Store secrets in environment variables rather than hard-coded values.
- Restrict access to admin routes and integration credentials.

## 14. Deployment Recommendations

For a production deployment:

- Use a reverse proxy such as Nginx or Apache.
- Run the app behind a process manager such as PM2.
- Enable HTTPS.
- Keep database credentials and API secrets in a secure secret store.
- Back up MySQL data regularly.

## 15. Contribution Guidelines

If you plan to extend the portal:

- Keep route handlers organized in [server.js](server.js)
- Place integration logic in [utils/](utils/)
- Keep frontend behavior in [JS/script.js](JS/script.js)
- Add comments for new API endpoints and integration logic

## 16. Summary

Study System is a practical educational portal that combines authentication, role-based dashboards, quizzes, resources, notifications, and classroom integrations in a single application. It is suitable for demos, learning environments, and lightweight institutional deployments.
