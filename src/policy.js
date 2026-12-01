/** A policy refused the job. */
export class PolicyError extends Error {}

/**
 * Runs every policy before the browser starts. A policy is a function that receives a copy of the job.
 * It refuses the job by throwing or by returning false. Any error is a refusal, so a broken policy
 * cannot let a job through.
 */
export async function applyPolicies(policies, job) {
  for (const policy of policies) {
    let allowed
    try {
      allowed = await policy(structuredClone(job))
    } catch (error) {
      throw new PolicyError(error?.message ?? String(error), { cause: error })
    }
    if (allowed === false) throw new PolicyError('A policy refused this job.')
  }
}
