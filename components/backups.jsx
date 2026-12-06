'use client';
// Settings → Backups: the passphrase, the copy in your cloud folder after each daily backup, Export backup and
// Restore from backup (src/bundle.js, src/cloud.js). Restore is in the setup guide too, for a new computer.
// The passphrase is only ever typed here and sent to Munto on this computer; nothing sends it back.
import { useEffect, useState } from 'react';
import { api, useApp } from './app.jsx';
import { Icon } from './ui.jsx';

const KEYCHAIN = { keychain: 'your Keychain', dpapi: 'Windows, encrypted for your account', 'secret-service': 'your keyring' };
const ago = (days) => (days == null ? 'not yet' : days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`);
const fmtDay = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

// A file as base64, for the JSON API (FileReader does it without copying the bytes around in JavaScript).
const readBase64 = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
  reader.onerror = () => reject(new Error('Munto couldn’t read that file'));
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
      <h1>Munto backup passphrase</h1>
      <p className="recovery-pass">{passphrase}</p>
      <p>{`Written down on ${fmtDay(new Date().toISOString())}.`}</p>
      <p>This passphrase opens your Munto backup files (<b>munto-….mbak</b>). Without it, nobody can open them: not you,
        not anyone else. Keep this paper somewhere safe, away from your computer.</p>
      <p>To restore on a new computer: install Munto, choose <b>Restore from backup</b> on the first screen, pick the
        newest backup file and type this passphrase.</p>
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
    if (!same) return setError('The two passphrases aren’t the same');
    setBusy(true); setError(null);
    try { onSaved(await api('/api/backup/passphrase', { method: 'POST', body: { passphrase: pass } })); toast('Backup passphrase saved'); } catch (err) { setError(err.message); }
    setBusy(false);
  }
  return (
    <form className="setup-form" onSubmit={save}>
      <p className="backup-warn">If you forget the passphrase, your backups can’t be opened. Nobody can get it back for you,
        so write it down or print the note, and keep it somewhere safe.</p>
      {changing ? <p className="sub">Only new backups use the new passphrase. The ones you already made still open with the old one.</p> : null}
      <label className="field-col"><span>{changing ? 'New passphrase' : 'Passphrase'}</span>
        <input type="password" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete="new-password" spellCheck={false} placeholder="At least 10 characters: a few words work well" /></label>
      <label className="field-col"><span>Type it again</span>
        <input type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" spellCheck={false} /></label>
      <div className="link-row">
        <button className="btn btn-ink" type="submit" disabled={busy || !same}><Icon name="check" />{busy ? 'Saving…' : 'Save the passphrase'}</button>
        <button className="btn" type="button" onClick={printNote} disabled={!same}>Print a recovery note</button>
        {onCancel ? <button className="btn btn-ghost" type="button" onClick={onCancel}>Cancel</button> : null}
      </div>
      {same ? <RecoveryNote passphrase={pass} /> : null}
      {error ? <p className="link-error" role="alert">{error}</p> : null}
    </form>
  );
}

// Restoring a backup file: on the Settings page, and in the setup guide for a new computer. Munto reloads
// afterwards, since everything on the page may have changed.
export function RestoreForm({ saved = false, onCancel }) {
  const [file, setFile] = useState(null);
  const [pass, setPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function restore(e) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const data = await readBase64(file);
      await api('/api/backup/restore', { method: 'POST', body: { data, passphrase: pass || undefined } });
      window.location.assign('/');
    } catch (err) { setError(err.message); setBusy(false); }
  }
  return (
    <form className="setup-form" onSubmit={restore}>
      <p>Choose a backup file (<b>munto-….mbak</b>) and type the passphrase it was made with. It brings back your
        transactions, pots, rules and your Enable Banking setup. AI keys aren’t in it: add yours again under Settings.</p>
      <label className="field-col"><span>Backup file</span>
        <input type="file" accept=".mbak,application/octet-stream" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setError(null); }} /></label>
      <label className="field-col"><span>Passphrase</span>
        <input type="password" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete="current-password" spellCheck={false}
          placeholder={saved ? 'Leave empty to use the one saved on this computer' : ''} /></label>
      <p className="sub">This replaces what’s in Munto now. A copy of it is kept first, in the backups folder in your data folder.</p>
      <div className="link-row">
        <button className="btn btn-ink" type="submit" disabled={busy || !file || (!pass && !saved)}>{busy ? 'Restoring…' : 'Restore'}</button>
        {onCancel ? <button className="btn btn-ghost" type="button" onClick={onCancel} disabled={busy}>Cancel</button> : null}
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
    if (pass !== again) return setError('The two passphrases aren’t the same');
    setBusy(true); setError(null);
    try { toast(`Backup saved as ${await exportBackup(pass)}`); onCancel(); } catch (err) { setError(err.message); setBusy(false); }
  }
  return (
    <form className="setup-form" onSubmit={run}>
      <p>The backup file is encrypted with this passphrase. You need it to restore the file, so keep it somewhere safe:
        nobody can open the file without it.</p>
      <label className="field-col"><span>Passphrase</span>
        <input type="password" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete="new-password" spellCheck={false} placeholder="At least 10 characters" /></label>
      <label className="field-col"><span>Type it again</span>
        <input type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" spellCheck={false} /></label>
      <div className="link-row">
        <button className="btn btn-ink" type="submit" disabled={busy || !pass || pass !== again}>{busy ? 'Making the backup file…' : 'Export backup'}</button>
        <button className="btn" type="button" onClick={printNote} disabled={!pass || pass !== again}>Print a recovery note</button>
        <button className="btn btn-ghost" type="button" onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
      {pass && pass === again ? <RecoveryNote passphrase={pass} /> : null}
      {error ? <p className="link-error" role="alert">{error}</p> : null}
    </form>
  );
}

// The cloud folder: chosen (desktop app) or typed (browser), then copied to after each daily backup.
function CloudFolder({ status, onStatus }) {
  const [typed, setTyped] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const cloud = status.cloud;
  async function use(folder) {
    setBusy('folder'); setError(null);
    try { onStatus(await api('/api/backup/folder', { method: 'POST', body: { folder } })); setEditing(false); setTyped(''); } catch (err) { setError(err.message); }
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
  if (!status.passphrase) return <p className="sub">Set a passphrase first: the copy is encrypted with it.</p>;
  const picker = status.canChoose ? (
    <button className="btn btn-sm" type="button" onClick={choose} disabled={!!busy}>{busy === 'folder' ? 'Copying…' : cloud ? 'Choose another folder' : 'Choose a folder'}</button>
  ) : (
    <form className="backup-path" onSubmit={(e) => { e.preventDefault(); use(typed); }}>
      <input type="text" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="The folder’s whole path, like /Users/you/Dropbox/Munto" spellCheck={false} aria-label="Cloud folder path" />
      <button className="btn btn-sm" type="submit" disabled={!!busy || !typed.trim()}>{busy === 'folder' ? 'Copying…' : 'Use this folder'}</button>
    </form>
  );
  return (
    <>
      {cloud ? (
        <>
          <p>{'After each daily backup, an encrypted copy goes to '}<code>{cloud.folder}</code>{'. The last 14 are kept.'}</p>
          {cloud.error ? (
            <p className="backup-warn" role="status">{`Last copied to the cloud folder: ${ago(cloud.daysAgo)}. ${cloud.error}`}</p>
          ) : cloud.daysAgo == null || cloud.daysAgo > 1 ? (
            <p className="backup-warn" role="status">{`Last copied to the cloud folder: ${ago(cloud.daysAgo)}.`}</p>
          ) : (
            <p className="setup-note"><Icon name="check" />{`Last copied ${ago(cloud.daysAgo)}.`}</p>
          )}
          <div className="link-row">
            <button className="btn btn-sm" type="button" onClick={copyNow} disabled={!!busy}>{busy === 'copy' ? 'Copying…' : 'Copy now'}</button>
            {status.canChoose ? picker : <button className="btn btn-sm" type="button" onClick={() => setEditing(!editing)} disabled={!!busy}>Change folder</button>}
            <button className="btn btn-sm btn-ghost" type="button" onClick={() => use(null)} disabled={!!busy}>Stop copying</button>
          </div>
          {editing && !status.canChoose ? picker : null}
        </>
      ) : (
        <>
          <p>Choose a folder your cloud app keeps in sync, like iCloud Drive, Dropbox or OneDrive. After each daily
            backup, an encrypted copy goes there, so a new computer can restore it.</p>
          <div className="link-row">{picker}</div>
        </>
      )}
      {error ? <p className="link-error" role="alert">{error}</p> : null}
    </>
  );
}

export function Backups() {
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
    try { toast(`Backup saved as ${await exportBackup()}`); } catch (err) { setError(err.message); }
    setBusy(false);
  }
  return (
    <section className="panel setup-backups" id="backups" aria-labelledby="backups-h">
      <div className="panel-head"><h2 id="backups-h">Backups</h2></div>
      {!status ? <p className="sub">{error ?? 'Loading…'}</p> : (
        <div className="backup-body">
          <p>Munto backs up your data every day, in its data folder on this computer. For when this computer is lost, or to
            move to a new one, make an <b>encrypted backup file</b>: your transactions, pots, rules and Enable Banking setup,
            locked with a passphrase. AI keys stay out of it.</p>

          <h3>Passphrase</h3>
          {!status.canRemember ? (
            <p className="sub">This computer has no keychain to keep a passphrase in{status.keychain === 'file' ? ' (on Linux: install secret-tool)' : ''}, so
              Munto asks for it each time you export a backup, and can’t copy to a cloud folder by itself.</p>
          ) : open === 'passphrase' || !status.passphrase ? (
            <PassphraseForm changing={!!status.passphrase} onSaved={(st) => { setStatus(st); setOpen(null); }} onCancel={status.passphrase ? () => setOpen(null) : null} />
          ) : (
            <div className="link-row">
              <p className="setup-note"><Icon name="check" />{`Saved in ${KEYCHAIN[status.keychain] ?? 'the keychain'}${status.passphrase.setAt ? ` on ${fmtDay(status.passphrase.setAt)}` : ''}`}</p>
              <button className="btn btn-sm" type="button" onClick={() => setOpen('passphrase')}>Change passphrase</button>
            </div>
          )}

          {status.canRemember ? (
            <>
              <h3>Copy to a cloud folder</h3>
              <CloudFolder status={status} onStatus={setStatus} />
            </>
          ) : null}

          <h3>Export and restore</h3>
          <div className="link-row">
            <button className="btn btn-sm" type="button" onClick={exportClicked} disabled={busy || open === 'export'}>{busy ? 'Making the backup file…' : 'Export backup'}</button>
            <button className="btn btn-sm" type="button" onClick={() => setOpen(open === 'restore' ? null : 'restore')} disabled={busy}>Restore from backup</button>
          </div>
          {error ? <p className="link-error" role="alert">{error}</p> : null}
          {open === 'export' ? <ExportForm onCancel={() => setOpen(null)} /> : null}
          {open === 'restore' ? <RestoreForm saved={!!status.passphrase} onCancel={() => setOpen(null)} /> : null}
        </div>
      )}
    </section>
  );
}
