---
paths:
  - '/wrangler.jsonc'
  - '/.dev.vars.example'
  - 'src/{environment,index,logger}.ts'
  - '/README.md'
---

# The deployment

The record is `.claude/decisions/deployment.md`. It also lists what is not
verified yet.

- `wrangler.jsonc` is public and the same for everyone: it names nothing of
  the account it is deployed to. What a deployment sets is a secret.
- A required secret stands in both lists, `secrets.required` and the one of
  `env.dev`; an optional one in `env.dev` alone. wrangler hands a local
  Worker the names of that second list and no other, and refuses to deploy
  while one of the first is missing.
- The two stores carry no id. After a first deploy from a terminal,
  wrangler writes the ids into the file: that change is the deployer's to
  keep or discard, and is never committed here.
- One address: `workers_dev` on, `preview_urls` off. A preview would keep a
  replaced version reachable, with the same secrets.
- `MCP_RESOURCE` is the deployed address, exactly. Access tokens are bound
  to it.
- `limits.cpu_ms` stands far above the most a call was seen to take.
  Measure on the deployed Worker before moving it. The connector needs the
  Workers Paid plan.
- The logs keep failures only.
- Cloudflare builds with the Node `.nvmrc` names. The other build settings
  live in the owner's dashboard and in no file. A build that fails at the
  install, on an unchanged lock, is its GitHub token first.
- A fault that reached production is undone by a revert, merged, or by the
  dashboard's rollback.
