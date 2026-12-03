require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const cron = require('node-cron');
const { createApp } = require('./app');
const { getDb, seedTestDeal, seedUsers } = require('./database');
const { seedSuccessPlans } = require('./successPlanSeed');
const { runBackup } = require('./backup');
const dealFinderRouter = require('./routes/deal-finder');

const app = createApp();
const PORT = process.env.PORT || 3001;

// Seed initial users (idempotent — only runs if users table is empty)
seedUsers();

// Seed 2027 Annual Success Plans from the workbook. Existing databases keep
// saved WTF numbers and only receive workbook Edge/priorities/notes where blank.
seedSuccessPlans();

// Seed test deal data in development only
if (process.env.NODE_ENV !== 'production') {
  seedTestDeal();
}

// ─── Database Backup — Daily Cron ────────────────────────────────────────────
// Runs at 2:00am Eastern — before business hours, after Deal Finder emails
cron.schedule('0 2 * * *', () => {
  runBackup().catch(e => console.error('[Backup] Unhandled error:', e.message));
}, { timezone: 'America/New_York' });

// ─── Deal Finder — Daily Cron ─────────────────────────────────────────────────
// Runs every morning at 7:00am Mountain Time for all active search profiles
cron.schedule('0 7 * * *', async () => {
  console.log('[Deal Finder] Starting daily cron run…');
  const db = getDb();
  const profiles = db.prepare('SELECT * FROM deal_finder_searches WHERE active = 1').all();
  console.log(`[Deal Finder] ${profiles.length} active profile(s) to process`);
  for (const profile of profiles) {
    try {
      await dealFinderRouter.runSearchAndEmail(profile);
      console.log(`[Deal Finder] Sent to ${profile.buyer_email} (${profile.industry} · ${profile.location})`);
    } catch (e) {
      console.error(`[Deal Finder] Failed for profile ${profile.id}:`, e.message);
    }
  }
  console.log('[Deal Finder] Daily cron complete');
}, { timezone: 'America/New_York' });

app.listen(PORT, () => {
  console.log(`PACQ server running on http://localhost:${PORT}`);
  console.log(`Auth: per-user bcrypt (initial password = username)`);
});
