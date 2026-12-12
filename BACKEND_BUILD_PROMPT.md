You are a Backend engineer implementing the connection of the "Al-Ghazi in History" project to Supabase and Cloudinary (and Google Drive/YouTube links). The project is React + Vite + Tailwind, and the whole interface currently runs on local sample (mock) data. Your task is to convert it into a real Backend without changing the interface.

## Reference files (they are in the project root itself, read all of them first)
1. `README.md`: the project's status and decisions (the actual code is the reference in any conflict).
2. `BACKEND_PLAN.md`: **the approved Backend design**: the tables (20), the relationships, RLS, the functions, the images, the keys, and the execution order. Implement it as it is. Any difference or improvement you propose, write it to me and wait for my approval before you implement it.
3. `STUDY_MAP.md`: the map of the project's files.

## Permissions and security (follow them literally)
- Work on a **test (dev)** Supabase project only. Do not touch any production project.
- Any destructive command (deleting tables/data, reset, changing policies on existing data): **ask for my approval before executing it**.
- All database changes are written as **migrations** in `supabase/migrations/` with ordered numbers. And do not change anything in the database without a migration.
- No secret key (service role, Cloudinary API secret, Google tokens) is allowed in the frontend code or in Git or in your replies. The secrets are in **Supabase Edge Function secrets** and the ignored `.env` files. And in the frontend only: `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` and `VITE_CLOUDINARY_CLOUD_NAME`.
- If you need a key or a setting from me, tell me what it is and how to put it, and do not ask me to type it in the chat.

## Architecture rules (non-negotiable)
1. **Pages and components do not talk to Supabase directly.** Everything goes through `src/services/`. And do not change the interface design (colors, font, Tailwind, the shape of the pages).
2. **Keep the names of the services' functions, their inputs, and the shape of their outputs** (camelCase with the same current fields). Create a `src/mappers/` layer that converts snake_case to camelCase, so that the pages do not change.
3. The `src/data/` files stay as a reference for the sample data and the seed files come out of them. No page imports them.
4. The functions are `async`, and ID comparison uses `String(a) === String(b)` where needed, and the Arabic texts for statuses come from `src/constants/statusLabels.js`.
5. Any multi-step operation (accepting a request, grading, cascading delete) = **a single RPC function** or CASCADE, not steps from the browser.
6. **The amounts are calculated on the server** (from `course_plans` and `books.price`), and not from the browser.
7. **The correct answers never reach the student's browser.** The grading of auto-graded questions is in `submit_exam`, and the exam is once per student (a unique constraint).
8. The video and handout links are fetched through `get_lesson_media` after checking the student's subscription or their permission for the lesson.
9. RLS is enabled on **every** table, and the student cannot change `profiles.role`.
10. New libraries allowed: `@supabase/supabase-js` and `browser-image-compression` only. Ask me first about anything else.
11. Do not modify any file outside the scope of the phase. And do not fix the old lint errors (in Chat, LessonPage, ExamTimer, CourseDetails, and DashboardResults) unless you have actually touched them.

## Settled decisions
- **The chat: completely out of scope.** It will be connected to Firebase later. Do not create tables, policies, or functions for the chat in Supabase, and do not touch `chatService` or `Chat.jsx` or `deleteAllMasterChatMessages`. They stay on the Mock.
- **Login:** by email and password. And if they typed a phone number, the `resolve-login` function gets the email. And email confirmation is not required for now.
- **The Master's account:** created once manually, and `role='admin'` via SQL (explain the steps to me).
- **The paid per-session subscription is canceled:** remove the `accessType = "lesson"` branch from `subscriptionService`, and the individual lesson is by a permission from the Master.
- **Starting data (seed):** the six grades, the payment method, and the settings, **in addition to a separate file** `seed_demo.sql` for the sample content (courses, units, lessons, exams, questions, books) **without fake students**. I will create the sample students from the site.
- **Images:** compression in the browser with `browser-image-compression` (maximum dimension 1600px, WebP, about 300KB, Web Worker), then a signed upload to Cloudinary through the Edge Function `cloudinary-sign` (for the Master only), and saving `image_url` + `image_public_id`, and deleting the old image on replacement or deletion through `cloudinary-delete`.
- **The storage meter:** the Edge Function `storage-usage` (for the Master only) checks the role, and saves the result for about an hour, and returns: Supabase (the database size), Cloudinary (the Admin API), and Google Drive (`about.get` with the `storageQuota` field via OAuth and the `drive.metadata.readonly` permission for read-only). Handle the absence of `limit` if the account is unlimited. Show the used, the limit, and the remaining, and check Google's current documentation. **I am the one who will do the Google approval in the browser**: write me a small script that produces the refresh token and its steps in detail, then I will put it into the secrets myself. Warn me if the app is in Testing mode because the token may expire within 7 days.

## Implementation phases (stop after each phase and wait for my approval)
1. **The foundation:** migrations for the tables, relationships, RLS, the helper functions, and the base seed.
2. **Public reading:** the services for the grades, courses, plans, units, lessons, books, and payment methods.
3. **Accounts:** `authService` and account sign-up (a trigger creates the profile) and login (+ by phone) and `AuthContext` and `getCurrentStudent` and route protection (`ProtectedRoute` and `AdminRoute`).
4. **The student journey:** subscriptions, lessons (`get_lesson_media`), exams (`get_exam_questions` and `submit_exam`, and remove `sessionStorage`), results, subscription and book requests, book ownership.
5. **The Master dashboard:** service by service (students, courses, exams, results, subscriptions, book requests, books, permissions, settings) with the accept, reject, grading, extend, end, and cascading delete functions and `delete-student`. Filtering, pagination, and statistics at the query level, not by loading the whole tables.
6. **Images:** `mediaService` and compression, upload, and deletion.
7. **Storage and hardening:** `storage-usage` (Supabase + Cloudinary + Google Drive), reviewing the secrets, and comprehensive testing.

## Required tests (write them, run them, and show me the result)
Test RLS and the functions with four identities: visitor, student A, student B, Master. And the minimum checks:
- The visitor reads only the published courses and the books, and does not read `lesson_media` or the exams.
- The student who is not subscribed: `get_lesson_media` and `get_exam_questions` must reject.
- The student never reads `question_answers`, nor another student's results.
- Submitting the same exam twice fails.
- The student cannot change `role` nor add themselves a subscription.
- Sending a forged `amount` in a subscription or book request is ignored, and the server calculates it.
- A duplicate `transaction_id` (even between the subscription table and the books table) is rejected.
- Accepting a request twice fails. And accepting a book request records the ownership, and deleting the request afterwards does not erase it.
- `grade_essays` calculates the final score = auto + essay, and saves each question's score on its own.
- Deleting a course/book/student deletes everything related to it and does not touch anything else.

## How to report after each phase
In Egyptian Arabic and briefly:
1. The new and modified files (with paths).
2. The migrations and functions that were applied.
3. The tests that were executed and their result (pass/fail with numbers).
4. **The steps I must do manually** (accounts, secrets, settings).
5. Any risks or questions.
And the code and SQL and table names in English. And before you start a phase, write me its plan in bullet points and wait for my approval.

## Start now
Read the project and `BACKEND_PLAN.md`, and reply to me with: (a) your understanding in 10 lines, (b) any conflict between the plan and the code you found, (c) your questions if any, (d) the steps you will need from me before Phase 1 (like creating a Supabase dev project). **And do not write any code before my approval.**

## Environment variables and secrets
I will prepare the keys myself in the environment files and the Supabase secrets. Use these names exactly, and do not ask me to paste any key in the chat:
- Frontend (`.env.local`): `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_CLOUDINARY_CLOUD_NAME`
- Local tools (`.env.admin`): `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_REF`, `SUPABASE_DB_PASSWORD`
- Edge Function secrets (the `.env.secrets` file and then `supabase secrets set --env-file .env.secrets`): `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`. And do not put in the secrets any name that starts with `SUPABASE_`.
- Do not use `service_role` in any frontend code or local script. Edge Functions get it automatically from Supabase.
- Add `.env`, `.env.admin`, and `.env.secrets` to `.gitignore`, and create a `.env.example` with names only and no values.
- In the project root there is a `check-env.mjs` script that checks the key files locally without printing their values. Run it yourself (`node check-env.mjs`) before any phase that needs keys, and report to me its result only. Do not read or print the contents of the `.env*` files in any reply.
- Before any phase that needs a key that is not there, tell me its name and stop, and do not guess or bypass.
- At the end, write me a list of all the keys you used so that I can change them.
- The things I must do myself are listed at the end of `BACKEND_PLAN.md`. If you stop in front of one of them, tell me in detail how to do it.
Start by reading @README.md and @BACKEND_PLAN.md and @STUDY_MAP.md (type @ and choose the file from the list). And do not write any code before my approval.


Addition for the accounts phase (Phase 3), implement it fully:
- Logout: make the logout button in DashboardSidebar and MasterSidebar and MasterTopbar call authService.signOut() instead of just navigate, and then redirect to the same current place.
- Keeping the session after refresh: AuthContext reads the session at startup and follows its changes.
- Changing the password in MasterSettings: verifies the current one and then actually changes it, with the same current interface.
- Route protection: /dashboard-student for any registered student, and /dashboard-master for the Master (admin) only, and the unregistered is redirected to /login.
- DashboardProfile page is display only: do not add editing to it.
- If you are going to add "Forgot password", ask me first.
