/**
 * JetNote Full Support Program: daily email trigger.
 *
 * Paste this file into the same Apps Script project as Code.gs (or a separate one).
 * Script Properties (Project Settings → Script properties):
 *   APP_URL              https://www.jetnote.id
 *   PROGRAM_CRON_SECRET  same value as the PROGRAM_CRON_SECRET env var in Vercel
 * Then run setupProgramTriggers() once from the editor and approve the permissions.
 *
 * The app sends at most one email per member per day, in batches of `limit`.
 * This loop keeps calling while the app reports remaining = 1, and stops before
 * Apps Script's 6-minute limit. Running it twice in a day is harmless.
 */
function runProgramDaily() {
  const props = PropertiesService.getScriptProperties();
  const appUrl = (props.getProperty('APP_URL') || '').replace(/\/+$/, '');
  const secret = props.getProperty('PROGRAM_CRON_SECRET');
  if (!appUrl || !secret) throw new Error('Set APP_URL and PROGRAM_CRON_SECRET in Script Properties');

  const started = Date.now();
  let batches = 0;
  let sent = 0;
  let failed = 0;
  while (Date.now() - started < 5 * 60 * 1000) {
    const res = UrlFetchApp.fetch(appUrl + '/api/program/cron/daily?limit=15', {
      method: 'post',
      headers: { Authorization: 'Bearer ' + secret },
      muteHttpExceptions: true,
    });
    const code = res.getResponseCode();
    if (code !== 200) {
      console.error('Program daily failed: HTTP ' + code + ' ' + res.getContentText().slice(0, 300));
      break;
    }
    const data = JSON.parse(res.getContentText());
    batches += 1;
    sent += data.sent || 0;
    failed += data.failed || 0;
    if (data.paused || !data.remaining) break;
  }
  console.log('Program daily: ' + batches + ' batches, ' + sent + ' sent, ' + failed + ' failed');
}

/** Run once: daily at ~09:00 in the script's timezone (set it to Asia/Jakarta in Project Settings). */
function setupProgramTriggers() {
  ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === 'runProgramDaily'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('runProgramDaily').timeBased().everyDays(1).atHour(9).create();
}
