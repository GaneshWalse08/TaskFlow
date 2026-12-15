# Free deployment

A public link that does not depend on your computer, using two free plans:

| Service | Runs |
|---|---|
| [Render](https://render.com) | The web app, API, one worker and Redis, together in one container |
| [Supabase](https://supabase.com) | PostgreSQL, which keeps all data |

Free plans change. Check the current terms of both before you start.

## 1. Create the database

1. Sign up at Supabase and create a project. Choose the Singapore region, the same as in `render.yaml`.
2. Use a database password with letters and numbers only, and save it somewhere safe.
3. **Turn the Data API off.** TaskFlow does not use it, and it could make the tables readable from outside.
4. Click **Connect** and copy the **Session pooler** address (port 5432). The direct address often does not work from Render.
5. Put your password in place of `[YOUR-PASSWORD]`, and add this at the end:

   ```
   ?sslmode=require&uselibpqcompat=true
   ```

This address is a secret. Do not commit or share it.

## 2. Create the tables

In PowerShell, in the project folder:

```powershell
$env:DATABASE_URL = "<the address from step 1>"
npm run db:migrate
Remove-Item Env:DATABASE_URL
```

Repeat this before deploying a version that has new migrations.

## 3. Deploy

1. Push the code to GitHub.
2. Sign up at Render with GitHub, then choose **New** > **Blueprint** and select this repository.
3. Paste the database address as `DATABASE_URL`. `JWT_SECRET` is created for you.
4. Wait for the build. The link looks like `https://taskflow-xxxx.onrender.com`.

Every push to `main` then deploys a new version.

## What to expect

- **Sleeping:** Render stops a free service after 15 minutes without visitors. The next visitor waits about one to two minutes. Opening the link before an interview avoids this.
- **While asleep,** nothing runs. Schedules continue with one catch-up run after waking.
- **Speed:** a free service has a tenth of a processor core, so jobs are much slower than in the benchmarks.
- **Database:** Supabase pauses a free project after about a week without use. Resume it in its dashboard.
- **One worker:** this setup cannot show one worker taking over from another. Use `npm run demo:crash` locally for that.

Limits for jobs, files and schedules are lower than usual, because anybody can register. They are set in [`docker/free/Dockerfile`](../docker/free/Dockerfile).

## How it fits in one container

[`start.js`](../docker/free/start.js) starts Redis, the API, nginx and the worker in order. If one stops unexpectedly, all stop and Render starts the container again. Redis saves nothing to disk, because the API rebuilds the queues from PostgreSQL.

The connection to the database is encrypted, but the server's certificate is not checked against a known authority. For real user data, use the [normal production setup](deployment.md).
