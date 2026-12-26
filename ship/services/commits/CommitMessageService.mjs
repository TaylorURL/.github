#!/usr/bin/env node
// Refuses a pull request whose title or text a reader who has never seen the code could not follow, that
// does not say why the change was made, or that hides that a system made it. The squash commit is the pull
// request's title and text, so this reads what will land. On main the commit is already permanent, so a
// message that went in some other way is only warned about there.
import { execFileSync } from 'node:child_process'
import { titleProblems, whyProblems } from '../../utils/commits/PlainEnglishUtility.mjs'

const OWNER = 'bradley-t-t'
// The git hook on each machine writes both lines on a commit a scheduled run makes. GitHub shows the
// Systemizer logo beside a commit that carries the second.
const MADE_BY = /^Made automatically by Systemizer\b.*$/m
const LOGO = /^Co-authored-by: Systemizer(?:\[bot\])? <[^>\s]+>$/im

const { EVENT, REPO, PR_NUMBER, AFTER } = process.env
const read = (path) => JSON.parse(execFileSync('gh', ['api', `repos/${REPO}/${path}`], { encoding: 'utf8', maxBuffer: 1 << 28 }))

const systemProblems = (body, commits) => {
  const stamped = commits.map((message) => message.replace(/\r/g, '')).find((message) => MADE_BY.test(message))
  const line = body.match(MADE_BY)?.[0]
  const problems = []
  if (stamped && !line) problems.push(`A system made this and the text does not say so. Add the line "${stamped.match(MADE_BY)[0]}".`)
  if ((stamped || line) && !LOGO.test(body)) {
    const logo = stamped?.match(LOGO)?.[0]
    problems.push(`The line that shows the Systemizer logo is missing. ${logo ? `End the text with "${logo}".` : 'Copy it from the commit the system made.'}`)
  }
  return problems
}

const report = (problems, level) => {
  for (const problem of problems) console.log(`::${level} title=ship:message::${problem}`)
}

if (EVENT === 'pull_request') {
  // Read now and not from the event, so running the check again after an edit reads the new text.
  const pull = read(`pulls/${PR_NUMBER}`)
  if (pull.user.login !== OWNER) {
    console.log(`Opened by ${pull.user.login}, so its wording is not judged.`)
    process.exit(0)
  }
  const body = (pull.body ?? '').replace(/\r/g, '')
  const commits = read(`pulls/${PR_NUMBER}/commits?per_page=100`).map((each) => each.commit.message)
  const problems = [...titleProblems(pull.title), ...whyProblems(body), ...systemProblems(body, commits)]
  report(problems, 'error')
  if (problems.length) {
    console.log('Edit the pull request\'s title or text, then run this check again.')
    process.exit(1)
  }
  console.log('The title is in plain English, the text says why, and a system that made the change is named.')
} else if (EVENT === 'push') {
  const landed = read(`commits/${AFTER}`)
  if (landed.author?.login !== OWNER || landed.parents.length > 1) process.exit(0)
  const [title, ...rest] = landed.commit.message.replace(/\r/g, '').split('\n')
  report([...titleProblems(title), ...whyProblems(rest.join('\n'))], 'warning')
}
