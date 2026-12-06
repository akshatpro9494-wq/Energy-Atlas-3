import React, { useState } from 'react';
import { Download, FileSpreadsheet, Globe, Loader2, ShieldCheck, Trash2, X } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { useCopilot } from '../../context/CopilotContext';
import { useWorkspace } from '../../context/WorkspaceContext';
import { exportUsageRecordsToCsv } from '../../engine/csv';
import { buildWorkspaceExportJson } from '../../engine/reports';

function downloadText(content: string, filename: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const PrivacyAndDataSection: React.FC = () => {
  const { language, setLanguage, t } = useLanguage();
  const { bundle, user, isDemoPreview, isSiteOwner, deleteActiveWorkspace } = useWorkspace();
  const { clearActiveWorkspaceHistory, clearAllMyHistory } = useCopilot();

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [typedName, setTypedName] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const slug =
    bundle.site.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'workspace';
  const dateStamp = new Date().toISOString().slice(0, 10);

  const handleJsonExport = () => {
    const json = buildWorkspaceExportJson(bundle);
    downloadText(json, `wattwise-workspace-${slug}-${dateStamp}.json`, 'application/json;charset=utf-8;');
    setFeedback('Downloaded full workspace JSON export.');
  };

  const handleCsvExport = () => {
    const csv = exportUsageRecordsToCsv(bundle.records);
    downloadText(csv, `wattwise-records-${slug}-${dateStamp}.csv`, 'text/csv;charset=utf-8;');
    setFeedback('Downloaded formula-safe CSV records export.');
  };

  const handleConfirmDelete = async () => {
    if (typedName.trim() !== bundle.site.name.trim()) return;
    setDeleteError(null);
    setDeleting(true);
    const res = await deleteActiveWorkspace();
    setDeleting(false);
    if (!res.ok) {
      setDeleteError(res.error ?? 'Could not delete workspace.');
      return;
    }
    clearActiveWorkspaceHistory();
    setConfirmOpen(false);
    setTypedName('');
    setFeedback('Workspace deleted permanently.');
  };

  return (
    <div className="space-y-6">
      {/* Language preference */}
      <section className="bg-[#FFFFFF] border border-[#D8DED3] rounded-[10px] p-6 space-y-4">
        <div className="border-b border-[#D8DED3] pb-3 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-[#193C31] flex items-center gap-2">
              <Globe className="h-4 w-4 text-[#648575]" aria-hidden="true" />
              <span>{t.settingsExtras.languageTitle}</span>
            </h2>
            <p className="text-xs text-[#586B60] mt-0.5">{t.settingsExtras.languageSubtitle}</p>
          </div>
        </div>

        <div
          className="inline-flex rounded-[8px] border border-[#D8DED3] bg-[#F4F3EC] p-1"
          role="group"
          aria-label={t.settingsExtras.languageTitle}
        >
          <button
            type="button"
            aria-pressed={language === 'en'}
            onClick={() => setLanguage('en')}
            className={`min-h-[44px] px-4 rounded-[6px] text-sm font-medium transition-colors duration-150 ${
              language === 'en' ? 'bg-[#193C31] text-white' : 'text-[#586B60] hover:text-[#193C31]'
            }`}
          >
            English
          </button>
          <button
            type="button"
            aria-pressed={language === 'hi'}
            onClick={() => setLanguage('hi')}
            className={`min-h-[44px] px-4 rounded-[6px] text-sm font-medium transition-colors duration-150 ${
              language === 'hi' ? 'bg-[#193C31] text-white' : 'text-[#586B60] hover:text-[#193C31]'
            }`}
          >
            हिन्दी (Hindi)
          </button>
        </div>
      </section>

      {/* Privacy, Data Export & Secure Deletion */}
      <section className="bg-[#FFFFFF] border border-[#D8DED3] rounded-[10px] p-6 space-y-5">
        <div className="border-b border-[#D8DED3] pb-3">
          <h2 className="text-lg font-semibold text-[#193C31] flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[#648575]" aria-hidden="true" />
            <span>{t.settingsExtras.privacyTitle}</span>
          </h2>
          <p className="text-xs text-[#586B60] mt-0.5">{t.settingsExtras.privacySubtitle}</p>
        </div>

        <ul className="space-y-1.5 text-xs text-[#586B60] list-disc pl-5 leading-relaxed">
          <li>
            Saved workspace records, tariffs, emission factors, appliances, scenarios, actions, and
            goals are scoped strictly to authorized workspace members in Cloud Firestore.
          </li>
          <li>
            Anonymous demo mode runs strictly in memory inside your browser tab and is never written
            to Firestore or sent to external AI services.
          </li>
          <li>
            When you send a chat message, FreeModel receives your message, bounded conversation history,
            and analytical context or deterministic tool results. Avoid entering personal information,
            addresses, credentials, or sensitive labels. Chat history is stored in this browser, not
            encrypted or synchronized across devices. Clearing local history does not remove provider records.
          </li>
        </ul>

        {user && !isDemoPreview && <div className="border-t border-[#D8DED3] pt-3 flex flex-wrap gap-2">
          <button type="button" onClick={() => { if (window.confirm('Clear local chat history for this workspace?')) { clearActiveWorkspaceHistory(); setFeedback('Local workspace chat history cleared.'); } }} className="min-h-[44px] px-3 rounded-lg border border-[#D8DED3] text-xs text-[#193C31]">Clear workspace chats</button>
          <button type="button" onClick={() => { if (window.confirm('Clear all of your local WattWise chats in this browser?')) { clearAllMyHistory(); setFeedback('All your local chat history cleared.'); } }} className="min-h-[44px] px-3 rounded-lg border border-[#D8DED3] text-xs text-[#193C31]">Clear all my chats</button>
        </div>}
        <div className="flex flex-wrap gap-2.5 pt-1">
          <button
            type="button"
            onClick={handleJsonExport}
            className="min-h-[44px] px-4 rounded-[8px] border border-[#D8DED3] bg-[#F4F3EC] text-[#193C31] text-xs sm:text-sm font-medium inline-flex items-center gap-2 hover:bg-[#E2EBD6] transition duration-100 active:scale-[0.985]"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>{t.settingsExtras.exportJsonBtn}</span>
          </button>
          <button
            type="button"
            onClick={handleCsvExport}
            className="min-h-[44px] px-4 rounded-[8px] border border-[#D8DED3] bg-[#FFFFFF] text-[#193C31] text-xs sm:text-sm font-medium inline-flex items-center gap-2 hover:bg-[#F4F3EC] transition duration-100 active:scale-[0.985]"
          >
            <FileSpreadsheet className="w-4 h-4" aria-hidden="true" />
            <span>{t.settingsExtras.exportCsvBtn}</span>
          </button>
        </div>

        {feedback && (
          <p role="status" aria-live="polite" className="text-xs font-medium text-[#193C31]">
            {feedback}
          </p>
        )}

        {/* Owner-only permanent deletion for real Firestore workspaces */}
        {!isDemoPreview && isSiteOwner && (
          <div className="border-t border-[#D8DED3] pt-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-[#991B1B]">
                {t.settingsExtras.deleteWorkspaceTitle}
              </p>
              <p className="text-xs text-[#586B60] mt-0.5 max-w-xl">
                {t.settingsExtras.deleteWorkspaceDesc}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setTypedName('');
                setDeleteError(null);
                setConfirmOpen(true);
              }}
              className="min-h-[44px] px-4 rounded-[8px] border border-[#991B1B]/40 bg-[#FFFFFF] text-[#991B1B] text-xs sm:text-sm font-medium inline-flex items-center gap-2 hover:bg-[#FDF2F2] shrink-0"
            >
              <Trash2 className="w-4 h-4" aria-hidden="true" />
              <span>{t.settingsExtras.deleteWorkspaceBtn}</span>
            </button>
          </div>
        )}
      </section>

      {/* Typed Confirmation Modal */}
      {confirmOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#222925]/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-ws-title"
        >
          <div className="w-full max-w-md rounded-xl border border-[#D8DED3] bg-white p-6 space-y-4 atlas-reveal">
            <div className="flex items-start justify-between gap-3">
              <h3 id="delete-ws-title" className="text-base font-semibold text-[#991B1B]">
                Permanently delete “{bundle.site.name}”?
              </h3>
              <button
                type="button"
                aria-label="Close dialog"
                onClick={() => setConfirmOpen(false)}
                className="min-h-[40px] min-w-[40px] -mr-2 -mt-2 flex items-center justify-center rounded-lg text-[#586B60] hover:bg-[#F4F3EC]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs leading-relaxed text-[#586B60]">
              This will permanently remove all usage records, anomaly notes, appliances, saved
              scenarios, actions, goals, and workspace settings. Download a JSON export first if you
              wish to retain a copy.
            </p>

            {deleteError && (
              <p role="alert" className="text-xs text-[#991B1B] bg-[#FDF2F2] border border-[#FECACA] rounded-lg px-3 py-2">
                {deleteError}
              </p>
            )}

            <div>
              <label htmlFor="confirm-ws-name" className="block text-xs font-medium text-[#222925] mb-1">
                Type <span className="font-semibold">{bundle.site.name}</span> to confirm
              </label>
              <input
                id="confirm-ws-name"
                type="text"
                value={typedName}
                onChange={(e) => setTypedName(e.target.value)}
                disabled={deleting}
                className="w-full min-h-[44px] rounded-lg border border-[#D8DED3] px-3 text-sm text-[#222925]"
              />
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[#D8DED3]">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmOpen(false)}
                className="min-h-[44px] px-4 rounded-lg border border-[#D8DED3] text-xs font-medium text-[#586B60] hover:bg-[#F4F3EC]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting || typedName.trim() !== bundle.site.name.trim()}
                onClick={() => void handleConfirmDelete()}
                className="min-h-[44px] px-4 rounded-lg bg-[#991B1B] text-white text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-45"
              >
                {deleting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{deleting ? 'Deleting…' : 'Delete permanently'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
