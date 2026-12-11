'use client';

import { useEffect, useState } from 'react';
import { companyFinderApi } from '@/lib/api';
import { AlertTriangle, Check, Loader2, Send, X } from 'lucide-react';
import { apiMessage, plainButton } from './shared';

interface Preview {
  to: string;
  subject: string;
  text: string;
  cannotEmail: string;
}

/** Shows the exact email one company would get, and can send a test to the site's own mailbox. */
export default function PreviewModal({ companyId, companyName, testAddress, onClose }: { companyId: string; companyName: string; testAddress: string; onClose: () => void }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState('');
  const [testing, setTesting] = useState(false);
  const [testNote, setTestNote] = useState('');

  useEffect(() => {
    let live = true;
    companyFinderApi
      .preview(companyId)
      .then((res) => live && setPreview(res.data.data))
      .catch((err) => live && setError(apiMessage(err, 'Could not build the preview.')));
    return () => {
      live = false;
    };
  }, [companyId]);

  const sendTest = async () => {
    setTesting(true);
    setTestNote('');
    try {
      const res = await companyFinderApi.sendTest(companyId);
      setTestNote(`Test sent to ${res.data.data.to}. The company did not get anything.`);
    } catch (err) {
      setTestNote(apiMessage(err, 'The test could not be sent.'));
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-[#201f1a] border border-[#3a372f] rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between p-5 border-b border-[#3a372f]">
          <h2 className="text-lg font-semibold text-[#f6f4ee]">Email to {companyName}</h2>
          <button onClick={onClose} className="text-[#b3ae9f] hover:text-[#f6f4ee]" aria-label="Close"><X className="w-5 h-5" /></button>
        </div>

        <div className="p-5 space-y-4">
          {error && <p className="text-sm text-red-300">{error}</p>}
          {!preview && !error && <div className="flex items-center gap-2 text-sm text-[#b3ae9f] py-8 justify-center"><Loader2 className="w-4 h-4 animate-spin" /> Loading</div>}

          {preview && (
            <>
              {preview.cannotEmail && (
                <div className="flex items-start gap-3 p-3 bg-amber-500/10 border border-amber-500/20 rounded-xl text-sm text-amber-200">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /><span>This email will not be sent: {preview.cannotEmail}</span>
                </div>
              )}
              <div className="text-sm">
                <p className="text-[#b3ae9f]">To</p>
                <p className="text-[#f6f4ee]">{preview.to || 'No email address'}</p>
              </div>
              <div className="text-sm">
                <p className="text-[#b3ae9f]">Subject</p>
                <p className="text-[#f6f4ee]">{preview.subject}</p>
              </div>
              <pre className="p-4 bg-[#141410] border border-[#3a372f] rounded-xl text-sm text-[#e2ded2] whitespace-pre-wrap break-words font-sans">{preview.text}</pre>
              <p className="text-xs text-[#b3ae9f]">
                This is the exact text. When it is really sent, links are counted through your own domain and a tiny picture is added to count opens.
              </p>

              <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-2">
                <button onClick={sendTest} disabled={testing || !testAddress} className={plainButton}>
                  {testing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  Send a test to {testAddress || 'your mailbox'}
                </button>
                {testNote && <span className="flex items-center gap-1.5 text-sm text-[#e2ded2]"><Check className="w-4 h-4 text-[#8fd18c] shrink-0" />{testNote}</span>}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
