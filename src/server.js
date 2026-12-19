// env first: it loads .env and stops the process if a required setting is missing
const env = require('./config/env');
const { recordErrorAsync } = require('./services/errorLog.service');
const app = require('./app');
const prisma = require('./config/prisma');
const { schedulePurge } = require('./services/account.service');
const { scheduleAutomaticHours } = require('./services/timesheet.service');
const { scheduleConversationPurge } = require('./services/assistantMemory.service');
const { scheduleIdempotencyPurge } = require('./middleware/idempotency');
const { scheduleEmails } = require('./services/notify.service');
const setupChecks = require('./utils/setupChecks');

// Requests still running when the host asks us to stop get this long to finish
const SHUTDOWN_TIMEOUT_MS = 10 * 1000;

// Express 5 hands a failed listen to this callback too, so it checks before announcing anything
const server = app.listen(env.PORT, async (listenError) => {
  if (listenError) {
    if (listenError.code !== 'EADDRINUSE') throw listenError;
    await setupChecks.explainPortInUse(env.PORT);
    process.exit(1);
  }
  console.log(`🚀 ShiftBuddy API running on port ${env.PORT}`);

  if (env.isProduction && env.corsAllowsAnyOrigin) {
    console.warn('⚠️  CORS_ORIGIN is open to every website — set it to the web app’s origin.');
  }

  // Setup mistakes that would otherwise surface as a vague error on the first login
  if (!env.isProduction) {
    setupChecks.checkPrismaClient(prisma);
    setupChecks.checkPort(env.PORT);
  }

  // Fail loudly at startup instead of on the first login attempt.
  try {
    await prisma.$queryRaw`SELECT 1`;
    console.log('✅ Database connected');
    setupChecks.setDatabase(true);
    // Accounts past their deletion grace period are erased here, then every hour
    schedulePurge();
    // Finished shifts' scheduled hours, for people who chose to have them added by themselves
    scheduleAutomaticHours();
    // Assistant conversations past their keeping time (Remember assistant chats)
    scheduleConversationPurge();
    // Answers kept for repeated saves, a day each
    scheduleIdempotencyPurge();
    // Change emails to the people a schedule is shared with, and the weekly reminder (EMAIL_JOBS)
    scheduleEmails();
  } catch (err) {
    const cause = err.message.split(/\r?\n/).filter(Boolean).pop();
    setupChecks.setDatabase(false, cause);
  }
});

const shutdown = (signal) => {
  console.log(`\n${signal} received. Shutting down gracefully...`);

  // A stuck connection must not keep the old process alive during a deploy
  setTimeout(() => {
    console.error('Shutdown timed out — forcing exit.');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS).unref();

  server.close(async () => {
    await prisma.$disconnect();
    console.log('Server closed, DB disconnected.');
    process.exit(0);
  });
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// A promise nobody awaited failed: log it (the request it belonged to has
// already been answered or timed out) rather than crash every other request.
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection:', reason);
  recordErrorAsync({ source: 'api', kind: 'crash', error: reason instanceof Error ? reason : new Error(String(reason)), where: 'unhandled promise rejection' });
});

// A throw nothing caught: the process is in an unknown state, so it is recorded and then
// ends (Render starts it again), as Node would have done — a second later, so the record lands.
process.on('uncaughtException', (err) => {
  console.error('Uncaught exception:', err);
  recordErrorAsync({ source: 'api', kind: 'crash', error: err, where: 'uncaught exception' });
  setTimeout(() => process.exit(1), 1000).unref();
});
