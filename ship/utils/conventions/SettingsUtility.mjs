// Says where a repo keeps its conventions settings, run log and logbook.
export const FOLDER = '.conventions'
export const SETTINGS = `${FOLDER}/conventions.json`
export const OLD_SETTINGS = ['conventions/conventions.json', '.conventions.json']
export const LOG = `${FOLDER}/log.json`
export const LOGBOOK = `${FOLDER}/logbook.json`

// `has` says whether a path exists. Returns the settings path in use, or null when the repo has none.
export const settingsPath = (has) => [SETTINGS, ...OLD_SETTINGS].find(has) ?? null
