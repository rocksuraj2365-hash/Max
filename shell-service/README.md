# MAX Workspace API

A restricted, authenticated workspace service for MAX Discord bot.

## Included
- Separate workspace directory per Discord user ID.
- File list/read/write/mkdir and single-file delete.
- Preinstalled Node.js/npm, Python 3/pip, Git, curl, Bash and common Linux utilities.
- Allowlisted commands: versions, pwd, ls, git init/status, Python and Node syntax checks.
- Bearer-token authentication, request limits, per-user rate limit, path traversal/symlink checks and workspace quotas.

## Deliberate restrictions
This is not an unrestricted terminal. It does not accept arbitrary shell strings, execute user Python/Node scripts, run apt, pip install, npm install, use sudo, or provide unrestricted network access. Those features require a stronger per-user OS/container isolation boundary than a shared free web service provides. Package managers and runtimes are present for version checks and future isolated workers; they are not exposed as arbitrary execution endpoints.

## Render Free
- Deploy this directory as a Docker web service.
- Set SHELL_API_TOKEN to a long random secret.
- Render Free has an ephemeral filesystem. User files can disappear after restart, redeploy or sleep. No persistence or 24/7 uptime is promised.
- Health: GET /health.

## API
All routes except /health require Authorization: Bearer SHELL_API_TOKEN.

POST /v1/command with JSON { "userId": "123456789012345678", "command": "node-version" }.

POST /v1/files/write with JSON { "userId": "123456789012345678", "path": "src/index.js", "content": "console.log('hello')" }.

GET /v1/files/list?userId=123456789012345678&path=.

GET /v1/files/read?userId=123456789012345678&path=src/index.js.

POST /v1/files/mkdir with JSON { "userId": "123456789012345678", "path": "src" }.

POST /v1/files/delete with JSON { "userId": "123456789012345678", "path": "src/old.js" }.

Syntax check: POST /v1/command with command syntax-check, language javascript or python, and a workspace-relative file path.
