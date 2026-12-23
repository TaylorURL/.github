# Ship

Ship is the GitHub Actions check that every TaylorURL repo runs. On a pull request it builds the site, loads its pages and looks for leaked private details, and on main it proves the new version went live. The TaylorURL organization page on GitHub is kept here too.

[![actions/checkout](https://img.shields.io/badge/dynamic/regex?url=https%3A%2F%2Fraw.githubusercontent.com%2FTaylorURL%2F.github%2Fmain%2Fship%2Faction.yml&search=actions%2Fcheckout%40%5Cw%2B%20%23%20v%28%5B%5Cd.%5D%2B%29&replace=%241&label=actions%2Fcheckout&logo=githubactions&logoColor=white&color=2088FF)](https://github.com/actions/checkout)
[![Node.js](https://img.shields.io/badge/dynamic/regex?url=https%3A%2F%2Fraw.githubusercontent.com%2FTaylorURL%2F.github%2Fmain%2Fship%2Faction.yml&search=node-version%3A%20%28%5B%5Cd.%5D%2B%29&replace=%241&label=Node.js&logo=nodedotjs&logoColor=white&color=417E38)](https://nodejs.org)
[![Playwright](https://img.shields.io/badge/dynamic/regex?url=https%3A%2F%2Fraw.githubusercontent.com%2FTaylorURL%2F.github%2Fmain%2Fship%2Fcheck.sh&search=playwright-core%40%28%5B%5Cd.%5D%2B%29&replace=%241&label=Playwright&logo=googlechrome&logoColor=white&color=2EAD33)](https://playwright.dev)
