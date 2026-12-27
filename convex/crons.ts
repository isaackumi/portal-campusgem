import { cronJobs } from 'convex/server'
import { internal } from './_generated/api'

const crons = cronJobs()
crons.interval('end expired calling sessions', { minutes: 1 }, internal.callCenter.expireStaleSessions)
export default crons
