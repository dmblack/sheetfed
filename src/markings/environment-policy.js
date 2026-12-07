// Anything except unset, empty, "0" or "false" turns the policy on, so "true", "yes" and "on" all work.
const isOn = (value = '') => !['', '0', 'false'].includes(value.trim().toLowerCase())

const allowed = (value = '') => value.split('|').map((item) => item.trim()).filter(Boolean)

/**
 * Optional policy that lets administrators limit markings to those that suit the environment.
 * It does nothing unless strict is true or STRICT_MARKINGS is on. Values are compared exactly, without
 * ranking. It helps prevent mistakes. It is not a security boundary.
 */
export const environmentPolicy = ({ env = process.env, strict = false } = {}) => ({ markings = {} }) => {
  if (!strict && !isOn(env.STRICT_MARKINGS)) return
  // Check the usual marking and the marking for every page name.
  for (const { classification, handling } of [markings, ...Object.values(markings.pages ?? {})]) {
    if (!classification) throw new Error('Strict markings: a classification is required.')
    for (const [value, name] of [[classification, 'CLASSIFICATION'], [handling, 'DLM']]) {
      if (value && !allowed(env[name]).includes(value)) {
        throw new Error(`Strict markings: "${value}" is not allowed by ${name}.`)
      }
    }
  }
}
