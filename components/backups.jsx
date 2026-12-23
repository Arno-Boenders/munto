'use client';
// Settings → Backups: the passphrase, the copy in your cloud folder after each daily backup, Export backup and
// Restore from backup (src/bundle.js, src/cloud.js). Restore is in the setup guide too, for a new computer.
// The passphrase is only ever typed here and sent to Munto on this computer; nothing sends it back.
import { useEffect, useState } from 'react';
import { api, useApp } from './app.jsx';
import { dateLocale, msg, t } from '@/lib/i18n.js';
import { Icon, rich } from './ui.jsx';

const KEYCHAIN = { keychain: msg('Saved in your Keychain'), dpapi: msg('Saved in Windows, encrypted for your account'), 'secret-service': msg('Saved in your keyring') };
const ago = (days) => (days == null ? t('not yet') : days === 0 ? t('today') : days === 1 ? t('yesterday') : t('{n} days ago', { n: days }));
const fmtDay = (iso) => new Date(iso).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'long', year: 'numeric' });

// A file as base64, for the JSON API (FileReader does it without copying the bytes around in JavaScript).
const readBase64 = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
  reader.onerror = () => reject(new Error(t('Munto couldn’t read that file')));
  reader.readAsDataURL(file);
});
function download(name, base64) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// A paper note with the passphrase, printed on its own (the rest of the page is hidden while printing).
function printNote() {
  document.body.classList.add('printing-note');
  const done = () => document.body.classList.remove('printing-note');
  window.addEventListener('afterprint', done, { once: true });
  window.print();
  setTimeout(done, 1000); // where print() doesn't wait for the dialog
}
function RecoveryNote({ passphrase }) {
  return (
    <div className="recovery-note" aria-hidden="true">
      <h1>{t('Munto backup passphrase')}</h1>
      <p className="recovery-pass">{passphrase}</p>
      <p>{t('Written down on {date}.', { date: fmtDay(new Date().toISOString()) })}</p>
      <p>{rich(t('This passphrase opens your Munto backup files ({files}). Without it, nobody can open them: not you, not anyone else. Keep this paper somewhere safe, away from your computer.', { files: <b>munto-….mbak</b> }))}</p>
      <p>{rich(t('To restore on a new computer: install Munto, choose {restore} on the first screen, pick the newest backup file and type this passphrase.', { restore: <b>{t('Restore from backup')}</b> }))}</p>
    </div>
  );
}

// Type the passphrase twice; the warning and the recovery note come with it.
function PassphraseForm({ changing, onSaved, onCancel }) {
  const { toast } = useApp();
  const [pass, setPass] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const same = pass.length > 0 && pass === again;
  async function save(e) {
    e.preventDefault();
    if (!same) return setError(t('The two passphrases aren’t the same'));
    setBusy(true); setError(null);
    try { onSaved(await api('/api/backup/passphrase', { method: 'POST', body: { passphrase: pass } })); toast(t('Backup passphrase saved')); } catch (err) { setError(err.message); }
    setBusy(false);
  }
  return (
    <form className="setup-form" onSubmit={save}>
      <p className="backup-warn">{t('If you forget the passphrase, your backups can’t be opened. Nobody can get it back for you, so write it down or print the note, and keep it somewhere safe.')}</p>
      {changing ? <p className="sub">{t('Only new backups use the new passphrase. The ones you already made still open with the old one.')}</p> : null}
      <label className="field-col"><span>{changing ? t('New passphrase') : t('Passphrase')}</span>
        <input type="password" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete="new-password" spellCheck={false} placeholder={t('At least 10 characters: a few words work well')} /></label>
      <label className="field-col"><span>{t('Type it again')}</span>
        <input type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" spellCheck={false} /></label>
      <div className="link-row">
        <button className="btn btn-ink" type="submit" disabled={busy || !same}><Icon name="check" />{busy ? t('Saving…') : t('Save the passphrase')}</button>
        <button className="btn" type="button" onClick={printNote} disabled={!same}>{t('Print a recovery note')}</button>
        {onCancel ? <button className="btn btn-ghost" type="button" onClick={onCancel}>{t('Cancel')}</button> : null}
      </div>
      {same ? <RecoveryNote passphrase={pass} /> : null}
      {error ? <p className="link-error" role="alert">{error}</p> : null}
    </form>
  );
}

// Restoring a backup file: on the Settings page, and in the setup guide for a new computer. Munto reloads
// afterwards, since everything on the page may have changed. `ownSetup`: this computer has an Enable Banking
// setup, which a restore keeps; without one, you can take the backup's.
export function RestoreForm({ saved = false, ownSetup, onCancel }) {
  const [file, setFile] = useState(null);
  const [pass, setPass] = useState('');
  const [bankSetup, setBankSetup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function restore(e) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const data = await readBase64(file);
      await api('/api/backup/restore', { method: 'POST', body: { data, passphrase: pass || undefined, bankSetup: !ownSetup && bankSetup } });
      window.location.assign('/');
    } catch (err) { setError(err.message); setBusy(false); }
  }
  return (
    <form className="setup-form" onSubmit={restore}>
      <p>{rich(ownSetup
        ? t('Choose a backup file ({files}) and type the passphrase it was made with. It brings back your accounts, transactions, pots, rules and budgets. The AI settings and Enable Banking setup on this computer stay as they are.', { files: <b>munto-….mbak</b> })
        : t('Choose a backup file ({files}) and type the passphrase it was made with. It brings back your accounts, transactions, pots, rules and budgets. The AI settings on this computer stay as they are (off on a new one).', { files: <b>munto-….mbak</b> }))}</p>
      <label className="field-col"><span>{t('Backup file')}</span>
        <input type="file" accept=".mbak,application/octet-stream" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setError(null); }} /></label>
      <label className="field-col"><span>{t('Passphrase')}</span>
        <input type="password" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete="current-password" spellCheck={false}
          placeholder={saved ? t('Leave empty to use the one saved on this computer') : ''} /></label>
      {!ownSetup ? (
        <div className="feature-list">
          <label className="check">
            <input type="checkbox" checked={bankSetup} onChange={(e) => setBankSetup(e.target.checked)} />
            <span><b>{t('Also restore the Enable Banking setup and its key')}</b>
              <span className="sub">{t('Tick this only for a backup you made yourself: your next bank link goes through the application in it. If you don’t, or the backup has no key (one exported in the browser), set up Enable Banking again under Settings.')}</span></span>
          </label>
        </div>
      ) : null}
      <p className="sub">{t('This replaces what’s in Munto now. A copy of it is kept first, in the backups folder in your data folder.')}</p>
      <div className="link-row">
        <button className="btn btn-ink" type="submit" disabled={busy || !file || (!pass && !saved)}>{busy ? t('Restoring…') : t('Restore')}</button>
        {onCancel ? <button className="btn btn-ghost" type="button" onClick={onCancel} disabled={busy}>{t('Cancel')}</button> : null}
      </div>
      {error ? <p className="link-error" role="alert">{error}</p> : null}
    </form>
  );
}

// Makes the backup file and hands it to the browser to save (the desktop app asks where).
async function exportBackup(passphrase) {
  const { name, data } = await api('/api/backup/export', { method: 'POST', body: passphrase ? { passphrase } : {} });
  download(name, data);
  return name;
}

// Export backup without a saved passphrase (or without a keychain): it asks, twice.
function ExportForm({ onCancel }) {
  const { toast } = useApp();
  const [pass, setPass] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function run(e) {
    e.preventDefault();
    if (pass !== again) return setError(t('The two passphrases aren’t the same'));
    setBusy(true); setError(null);
    try { toast(t('Backup saved as {file}', { file: await exportBackup(pass) })); onCancel(); } catch (err) { setError(err.message); setBusy(false); }
  }
  return (
    <form className="setup-form" onSubmit={run}>
      <p>{t('The backup file is encrypted with this passphrase. You need it to restore the file, so keep it somewhere safe: nobody can open the file without it.')}</p>
      <label className="field-col"><span>{t('Passphrase')}</span>
        <input type="password" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete="new-password" spellCheck={false} placeholder={t('At least 10 characters')} /></label>
      <label className="field-col"><span>{t('Type it again')}</span>
        <input type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" spellCheck={false} /></label>
      <div className="link-row">
        <button className="btn btn-ink" type="submit" disabled={busy || !pass || pass !== again}>{busy ? t('Making the backup file…') : t('Export backup')}</button>
        <button className="btn" type="button" onClick={printNote} disabled={!pass || pass !== again}>{t('Print a recovery note')}</button>
        <button className="btn btn-ghost" type="button" onClick={onCancel} disabled={busy}>{t('Cancel')}</button>
      </div>
      {pass && pass === again ? <RecoveryNote passphrase={pass} /> : null}
      {error ? <p className="link-error" role="alert">{error}</p> : null}
    </form>
  );
}

// The cloud folder: chosen in the desktop app, then copied to after each daily backup. The browser shows it, but
// can't set one (see api.js).
function CloudFolder({ status, onStatus }) {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const cloud = status.cloud;
  async function use(folder) {
    setBusy('folder'); setError(null);
    try { onStatus(await api('/api/backup/folder', { method: 'POST', body: { folder } })); } catch (err) { setError(err.message); }
    setBusy(null);
  }
  async function choose() {
    setError(null);
    try { const { folder } = await api('/api/backup/folder/choose', { method: 'POST', body: {} }); if (folder) await use(folder); } catch (err) { setError(err.message); }
  }
  async function copyNow() {
    setBusy('copy'); setError(null);
    try { onStatus(await api('/api/backup/copy', { method: 'POST', body: {} })); } catch (err) { setError(err.message); }
    setBusy(null);
  }
  if (!status.passphrase && status.canChoose) return <p className="sub">{t('Set a passphrase first: the copy is encrypted with it.')}</p>;
  const picker = status.canChoose ? (
    <button className="btn btn-sm" type="button" onClick={choose} disabled={!!busy}>{busy === 'folder' ? t('Copying…') : cloud ? t('Choose another folder') : t('Choose a folder')}</button>
  ) : null;
  return (
    <>
      {cloud ? (
        <>
          <p>{rich(t('After each daily backup, an encrypted copy goes to {folder}. The last 14 are kept.', { folder: <code>{cloud.folder}</code> }))}</p>
          {cloud.error ? (
            <p className="backup-warn" role="status">{`${t('Last copied to the cloud folder: {when}.', { when: ago(cloud.daysAgo) })} ${cloud.error}`}</p>
          ) : cloud.daysAgo == null || cloud.daysAgo > 1 ? (
            <p className="backup-warn" role="status">{t('Last copied to the cloud folder: {when}.', { when: ago(cloud.daysAgo) })}</p>
          ) : (
            <p className="setup-note"><Icon name="check" />{t('Last copied {when}.', { when: ago(cloud.daysAgo) })}</p>
          )}
          <div className="link-row">
            <button className="btn btn-sm" type="button" onClick={copyNow} disabled={!!busy}>{busy === 'copy' ? t('Copying…') : t('Copy now')}</button>
            {picker}
            <button className="btn btn-sm btn-ghost" type="button" onClick={() => use(null)} disabled={!!busy}>{t('Stop copying')}</button>
          </div>
        </>
      ) : (
        <>
          <p>{t('Choose a folder your cloud app keeps in sync, like iCloud Drive, Dropbox or OneDrive. After each daily backup, an encrypted copy goes there, so a new computer can restore it.')}</p>
          {picker ? <div className="link-row">{picker}</div> : <p className="sub">{t('Choose the backup folder in the Munto desktop app.')}</p>}
        </>
      )}
      {error ? <p className="link-error" role="alert">{error}</p> : null}
    </>
  );
}

// `bank`: the Enable Banking part of the setup state (setupState in src/api.js).
export function Backups({ bank }) {
  const { toast } = useApp();
  const [status, setStatus] = useState(null);
  const [open, setOpen] = useState(null); // 'passphrase' | 'export' | 'restore'
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => { api('/api/backup').then(setStatus).catch((err) => setError(err.message)); }, []);
  // With a saved passphrase, Export is one click.
  async function exportClicked() {
    if (!status.passphrase) return setOpen(open === 'export' ? null : 'export');
    setBusy(true); setError(null);
    try { toast(t('Backup saved as {file}', { file: await exportBackup() })); } catch (err) { setError(err.message); }
    setBusy(false);
  }
  return (
    <section className="panel setup-backups" id="backups" aria-labelledby="backups-h">
      <div className="panel-head"><h2 id="backups-h">{t('Backups')}</h2></div>
      {!status ? <p className="sub">{error ?? t('Loading…')}</p> : (
        <div className="backup-body">
          <p>{rich(t('Munto backs up your data every day, in its data folder on this computer. For when this computer is lost, or to move to a new one, make an {file}: your transactions, pots, rules and Enable Banking setup, locked with a passphrase. AI settings and keys stay out of it.', { file: <b>{t('encrypted backup file')}</b> }))}</p>

          <h3>{t('Passphrase')}</h3>
          {!status.canRemember ? (
            <p className="sub">{status.keychain === 'file'
              ? t('This computer has no keychain to keep a passphrase in (on Linux: install secret-tool), so Munto asks for it each time you export a backup, and can’t copy to a cloud folder by itself.')
              : t('This computer has no keychain to keep a passphrase in, so Munto asks for it each time you export a backup, and can’t copy to a cloud folder by itself.')}</p>
          ) : status.canChoose && (open === 'passphrase' || !status.passphrase) ? (
            <PassphraseForm changing={!!status.passphrase} onSaved={(st) => { setStatus(st); setOpen(null); }} onCancel={status.passphrase ? () => setOpen(null) : null} />
          ) : status.passphrase ? (
            <div className="link-row">
              <p className="setup-note"><Icon name="check" />{`${t(KEYCHAIN[status.keychain] ?? msg('Saved in the keychain'))}${status.passphrase.setAt ? ` ${t('on {date}', { date: fmtDay(status.passphrase.setAt) })}` : ''}`}</p>
              {status.canChoose ? <button className="btn btn-sm" type="button" onClick={() => setOpen('passphrase')}>{t('Change passphrase')}</button> : null}
            </div>
          ) : (
            <p className="sub">{t('Save the passphrase in the Munto desktop app. In the browser, Export backup asks for it each time.')}</p>
          )}
          {!status.canChoose && status.passphrase ? (
            <p className="sub">{t('Change the passphrase in the Munto desktop app.')}</p>
          ) : null}

          {status.canRemember ? (
            <>
              <h3>{t('Copy to a cloud folder')}</h3>
              <CloudFolder status={status} onStatus={setStatus} />
            </>
          ) : null}

          <h3>{t('Export and restore')}</h3>
          {!bank.exportsKey && bank.configured && bank.keyStore !== '.env' ? (
            <p className="sub">{t('Exported in the browser, a backup leaves out your Enable Banking key: you add it again on the new computer. Export from the desktop app to take it along.')}</p>
          ) : null}
          <div className="link-row">
            <button className="btn btn-sm" type="button" onClick={exportClicked} disabled={busy || open === 'export'}>{busy ? t('Making the backup file…') : t('Export backup')}</button>
            <button className="btn btn-sm" type="button" onClick={() => setOpen(open === 'restore' ? null : 'restore')} disabled={busy}>{t('Restore from backup')}</button>
          </div>
          {error ? <p className="link-error" role="alert">{error}</p> : null}
          {open === 'export' ? <ExportForm onCancel={() => setOpen(null)} /> : null}
          {open === 'restore' ? <RestoreForm saved={!!status.passphrase} ownSetup={bank.ownSetup} onCancel={() => setOpen(null)} /> : null}
        </div>
      )}
    </section>
  );
}
