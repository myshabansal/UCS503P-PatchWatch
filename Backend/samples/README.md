# Sample dependency files

Real `package.json` dependency lists from public GitHub projects, for demos and testing.

| File | Source | What it shows |
|---|---|---|
| `node-express-boilerplate-STEP1-original.json` | [hagopj13/node-express-boilerplate](https://github.com/hagopj13/node-express-boilerplate) | Original dependencies: highest CVSS 10.0 (mongoose), 1 AGPL license warning |
| `node-express-boilerplate-STEP2-critical-fixed.json` | same, with mongoose, nodemailer, jsonwebtoken upgraded | Critical issues fixed: highest CVSS drops to 7.5 |
| `node-express-boilerplate-STEP3-all-upgraded.json` | same, every dependency on its latest npm version | No known vulnerabilities |
| `node-express-realworld-example-app.json` | [gothinkster/node-express-realworld-example-app](https://github.com/gothinkster/node-express-realworld-example-app) | Highest CVSS 8.7 (axios), no criticals, all licenses allowed |
| `react-redux-realworld-example-app.json` | [gothinkster/react-redux-realworld-example-app](https://github.com/gothinkster/react-redux-realworld-example-app) | Small React app, `marked` vulnerabilities |

Scores are live from OSV.dev, so they can change as new advisories are published.
