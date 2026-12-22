import { useState } from 'react';
import { FileIcon } from './CodeTranscript.jsx';
import { Counts } from './CodeDiff.jsx';
import CommandAccess from './CommandAccess.jsx';
import { Box, Folder, Laptop, ListChecks } from '../ui/icons.jsx';
import { totals } from '../../lib/codeview.js';
import { baseName } from '../../lib/artifacts.js';
import { t } from '../../i18n.jsx';

const SHOWN = 5;

export default function CodeActivity({ access, files, changes, live, project, onOpenProject, onOpenFile, onOpenFiles, onOpenChanges }) {
  const [all, setAll] = useState(false);
  const writing = live && live.path ? live.path : null;
  const written = changes.map(c => c.path).reverse();
  const outputs = writing ? [writing, ...written.filter(p => p !== writing)] : written;
  const shown = all ? outputs : outputs.slice(0, SHOWN);
  const sum = totals(changes);
  return (
    <aside className="cx-activity" aria-label={t('Session activity')}>
      <section>
        <h2>{t('Workspace')}</h2>
        <div className="cx-ac-row static" data-tip={t('Runs on this server, in a private folder for each session')}><Laptop /><span>{t('Private folder')}</span></div>
        <CommandAccess access={access} className="cx-ac-row static" />
        <button type="button" className="cx-ac-row" onClick={onOpenFiles}>
          <Folder /><span>{files.length === 1 ? t('1 file') : t('{n} files', { n: files.length })}</span>
        </button>
        {project && (
          <button type="button" className="cx-ac-row" onClick={onOpenProject} data-tip={t('This session started from a copy of this project. Open the project.')}>
            <Box /><span>{project.name}</span>
          </button>
        )}
      </section>
      {outputs.length > 0 && (
        <section>
          <h2>{t('Outputs')}</h2>
          {shown.map(p => (
            <button key={p} type="button" className="cx-ac-row" onClick={() => onOpenFile(p)} data-tip={p}>
              <FileIcon path={p} /><span>{baseName(p)}</span>
              {p === writing && <span className="cx-frow-live" aria-label={t('Writing…')} />}
            </button>
          ))}
          {outputs.length > SHOWN && (
            <button type="button" className="cx-ac-more" aria-expanded={all} onClick={() => setAll(a => !a)}>{all ? t('Show less') : t('Show more')}</button>
          )}
        </section>
      )}
      {changes.length > 0 && (
        <section>
          <h2>{t('Changes')}</h2>
          <button type="button" className="cx-ac-row" onClick={onOpenChanges}>
            <ListChecks /><span>{changes.length === 1 ? t('1 file changed') : t('{n} files changed', { n: changes.length })}</span>
            <Counts adds={sum.adds} dels={sum.dels} />
          </button>
        </section>
      )}
    </aside>
  );
}