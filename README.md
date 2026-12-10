# Innovation Club website (Node.js version)

A complete website for a student-run innovation club: public pages for prospective members, and an officer admin area to run applications, team matching, events and content. Node.js + Express + SQLite. Two dependencies, no build step, no database server to install.

**For students:** browse and filter projects, apply (beginners welcome), follow your application with a reference code, RSVP to events, add events to your calendar.
**For officers:** review applications, match accepted applicants to teams (with manual override), manage projects / events / news / team / FAQ, read messages, export CSVs, change every club detail from Settings.

## Quick start

You need **Node.js 22.13 or newer**. Check with `node --version`. If you do not have it, install the LTS from https://nodejs.org (or `brew install node`).

Open Terminal in this folder (the one containing `package.json`; if you unzipped to your Desktop: `cd ~/Desktop/Innovation-Club`), then run these **one line at a time**. Do not paste comments after a command: macOS Terminal passes them to the command as arguments and it fails.

```bash
npm run create-admin
```

Answer its questions (your username has no spaces, for example `mohammad`). When it says the admin was created, run this as a separate step:

```bash
npm start
```

If you downloaded the project from GitHub instead of the zip, there is no `node_modules` folder yet, so run `npm install` once before the two lines above. Run `create-admin` on its own: it asks questions, so any command pasted after it would be typed into its prompts. It asks for a username and a password of 10 or more characters (you will not see it as you type). Then open http://127.0.0.1:3000 and sign in at `/admin`.

The database is created on first run with the club's three projects (RayTracer in C, Medicine Helper Robot, TireGuard) plus **sample content** (events, news, team, FAQ and applicants) so you can see the site working. When you are ready for real students, use **Admin > Dashboard > Remove sample content**. Your three projects stay. Then fill in **Settings** (contact email, social links, about text).

Run the tests with `npm test` (146 tests, about 25 seconds). For development with automatic restarts use `npm run dev`.

## Your club's details: `club.config.js`

One file holds everything about your club: name, tagline, university, address, meeting room, map link, contact details, the About text, whether applications are open, and your projects. Edit it, run `npm run apply-config`, then refresh the browser. If a line is wrong, the command says which one and changes nothing.

- **Location.** `address` is the campus address. It is set to the university's official main-campus address (30 South Puzhu Road, Nanjing 211816), and the file has the Xinmofan Road campus line ready to swap in. `location` is your own building and room, which only you know, so it starts empty and the site shows just the address. Events with no place of their own happen at the room (or the address). To show a Map link, paste a share link from Amap, Baidu Maps or Google Maps into `map_url`.
- **Two places to edit.** You can also change club details in **Admin > Settings**, but `apply-config` writes the file's values over them, so pick one place and stay with it.
- **Projects.** The three projects (RayTracer in C, Medicine Helper Robot, TireGuard) are in the same file. They are real content, so "Remove sample content" never deletes them. `apply-config` only adds a project that is missing. It never changes a project you edited in **Admin > Projects**.
- **Skills must match the tick boxes** on the application form (the list is in `src/constants.js`), because the matcher compares skill names. The command warns you about any skill that has no tick box.
- **An older database** that still has the sample projects or made-up rooms: the made-up rooms are cleaned up automatically the next time the site starts (anything you typed yourself is kept). To swap the sample projects for yours, run `node manage.js replace-sample-projects`.

## The design

- **The homepage hero is a live ray tracer**, because the club builds one. `public/js/render.js` is about 250 lines of plain JavaScript: three spheres on a mirror floor, hard shadows, reflections and a glowing light. It starts as chunky pixels and sharpens in steps. The light follows your cursor, each sphere is one project (click it to open the project), and when everything is still it renders one extra-sharp picture. It pauses when off screen and honours the reduced-motion setting. With JavaScript off, the page shows a pre-rendered picture instead (`public/img/render-poster.jpg`).
- **Every category has a colour** that follows its projects everywhere: the sphere, the tile, the left edge and the stage rail. The colours are the `.tag-*` lines at the top of `public/css/style.css`. To add a category, add it to `TAGS` in `src/constants.js`, give it a colour line in the stylesheet, and optionally a drawing in `views/_macros.html` (a test checks that every category has both).
- **Light and dark.** The site follows the visitor's system setting, and the toggle in the header remembers their choice. The hero is always dark.
- **Skill picker.** On the Projects page, visitors tick what they can do. Projects re-order by how much of what they need the visitor already has, and each Apply link opens the form with those skills ticked.
- **Type.** Bricolage Grotesque, bundled in `public/fonts` (no Google Fonts, so it works wherever the site is reachable).
- **To refresh the fallback picture** after changing the scene: open the homepage, wait about ten seconds, run `copy(document.querySelector('.stage-canvas').toDataURL('image/jpeg', 0.82))` in the browser console, and save the decoded image as `public/img/render-poster.jpg`.
- **Browsers.** Built for browsers from 2023 onward. Older ones still work, but skill pills will not highlight when ticked.

## How applications work

1. A student applies at `/join`. They get a reference code (shown once) and can check status at `/status` with their email + code.
2. An officer reviews it in **Admin > Applications** and accepts, waitlists or rejects. (Turn on *Accept applications automatically* in Settings to skip this.)
3. **Admin > Matcher** suggests a team for every accepted applicant. The officer can change any suggestion, then confirms. **Exactly what is on screen is saved**, and projects that filled up in the meantime skip the extra people.
4. Placed applicants see their project on the status page, and get an email if email is set up.

### How the matcher decides

- A project's score for an applicant is the share of the skills it needs that the applicant has. Extra skills never lower it.
- Choosing a project (1st / 2nd / 3rd) adds a small bonus. Skills still count most, and a beginner with no matching skills can still be placed in a project they chose.
- Applicants are offered their chosen projects first, then any project that needs their skills.
- If two applicants score exactly the same for the last slot, the **earlier application wins**.
- The result is a *stable matching* (Gale-Shapley): no applicant and project would both prefer each other over what they got. The tests verify this by brute force on 300 random cases.

Code: `src/matching.js` (plain JavaScript, no database, no web framework).

## Settings and environment variables

Everything about the club (name, tagline, contact, links, about text, whether applications are open) is edited in **Admin > Settings**. Technical options are environment variables:

| Variable | What it does |
|---|---|
| `PORT` | Port to listen on. Default 3000. |
| `HOST` | Address to listen on. Default `127.0.0.1` (this computer only). With `NODE_ENV=production` the default becomes `0.0.0.0`. |
| `NODE_ENV` | `production` for a public server. `development` reloads templates on every request. |
| `IC_SECRET_KEY` | Signs login sessions. If not set, one is generated and kept in `instance/secret_key`. |
| `IC_INSTANCE` | Folder for the database and secret key. Default `./instance`. |
| `IC_SEED_DEMO` | Set to `0` to start with an empty site instead of sample content. |
| `IC_HTTPS` | Set to `1` when served over HTTPS (marks the login cookie `Secure`). |
| `IC_PROXY` | Set to `1` behind a proxy or host that sets `X-Forwarded-*`, so rate limits see real visitor addresses. |
| `IC_SMTP_HOST`, `IC_SMTP_PORT` (587), `IC_SMTP_USER`, `IC_SMTP_PASS`, `IC_SMTP_FROM`, `IC_SMTP_SSL=1` | Optional email. Without `IC_SMTP_HOST` the site works normally and sends nothing. Sending uses the optional `nodemailer` package. |

On Windows, set variables with `set NAME=value` (Command Prompt) or `$env:NAME="value"` (PowerShell) before `npm start`.

## Putting it online

```bash
NODE_ENV=production IC_HTTPS=1 IC_PROXY=1 npm start
```

- The host must keep the `instance/` folder between restarts (a persistent disk or volume). On hosts with a wiped filesystem, your applicants would disappear.
- Create the admin on the server with `npm run create-admin`.
- **Back up regularly:** `node manage.js backup` (saves to `instance/backups/`) or *Admin > Settings > Download database backup*.
- Never expose the site without HTTPS. Most hosts (Render, Railway, Fly.io) provide it.

## Command line

```bash
node manage.js create-admin [username]
node manage.js list-admins
node manage.js delete-admin username
node manage.js reset-password username
node manage.js replace-sample-projects
node manage.js seed-demo
node manage.js remove-demo
node manage.js backup
```

## Privacy

Applications store name, student ID, email, skills, and an optional portfolio link and message. Only signed-in officers can read them. Public pages never show applicant data. A name appears on a project page only if the applicant ticked the box and an officer placed them. `instance/` and `*.db` are in `.gitignore` so applicant data is never committed. Check your university's rules for storing student IDs and add a privacy statement if required.

## Project layout

```
server.js        starts the web server
manage.js        command line tools
src/app.js       Express setup, security headers, error pages
src/pages.js     public routes
src/admin.js     admin routes, generic content editor, matcher confirm
src/matching.js  the matching algorithm
src/db.js        database access, migrations runner, removable sample content
src/security.js  signed-cookie sessions, CSRF, rate limiting, password hashing
src/util.js      validation, CSV and calendar output
src/mailer.js    optional email
migrations/      numbered SQL files that build the database
views/           page templates (Nunjucks) and views/admin/
public/          css, js, bundled font (no Google Fonts), served at /static
test/            tests (node:test)
```

**Changing the database later:** add a new file such as `migrations/002_add_something.sql`. Never edit a shipped one. Existing databases upgrade automatically on start and keep their data.
**Adding a managed content type:** add an entry to `RES` in `src/admin.js` and its table to a migration. The admin list, form and validation come for free.

## Known limits

SQLite on a single server (fine for a club). English only. No image uploads. Emails need your own SMTP account. Node's built-in SQLite module is marked experimental by the Node team; its interface has been stable for this use, and the tests cover every query the site runs.
