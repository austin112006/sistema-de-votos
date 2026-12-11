import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, ExternalLink, Smartphone } from 'lucide-react';

interface QrCodeCardProps {
  sessionCode: string;
  syncMode?: 'local' | 'supabase';
  onOpenMobilePreview?: () => void;
}

export function buildMobileJoinUrl(
  sessionCode: string,
  syncMode: 'local' | 'supabase' = 'local'
): string {
  if (typeof window === 'undefined') {
    return `?mode=mobile&session=${encodeURIComponent(sessionCode)}${syncMode === 'supabase' ? '&sync=supabase' : ''}`;
  }
  const url = new URL(window.location.origin + window.location.pathname);
  url.searchParams.set('mode', 'mobile');
  url.searchParams.set('session', sessionCode);
  if (syncMode === 'supabase') {
    url.searchParams.set('sync', 'supabase');
  } else {
    url.searchParams.delete('sync');
  }
  return url.toString();
}

export const QrCodeCard: React.FC<QrCodeCardProps> = ({
  sessionCode,
  syncMode = 'local',
  onOpenMobilePreview,
}) => {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  const mobileUrl = buildMobileJoinUrl(sessionCode, syncMode);

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(mobileUrl, {
      width: 220,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0B1120',
        light: '#FFFFFF',
      },
    })
      .then((dataUrl) => {
        if (active) setQrDataUrl(dataUrl);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });

    return () => {
      active = false;
    };
  }, [mobileUrl]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(mobileUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div className="bg-[#131C30] border border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row items-center gap-5">
      <div className="bg-white p-2 rounded-lg shrink-0 w-[144px] h-[144px] flex items-center justify-center">
        {qrDataUrl ? (
          <img
            src={qrDataUrl}
            alt={`Código QR para votar en la sesión ${sessionCode}`}
            className="w-full h-full object-contain"
          />
        ) : (
          <span className="text-xs text-slate-600 text-center">Generando QR…</span>
        )}
      </div>

      <div className="min-w-0 flex-1 space-y-3 text-center sm:text-left">
        <div>
          <div className="text-xs text-amber-400 font-semibold">Acceso para Curules (Celular)</div>
          <div className="font-condensed text-3xl font-bold text-white tracking-wide mt-0.5">
            {sessionCode}
          </div>
          <p className="text-xs text-slate-400 mt-1 break-all">
            {syncMode === 'supabase'
              ? mobileUrl
              : 'Modo demostración: este código solo funciona en este navegador. Cree una sala en línea para usar celulares.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2.5">
          <button
            type="button"
            onClick={handleCopy}
            className="min-h-[44px] px-4 py-2 rounded-lg bg-[#1E293B] hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-100 inline-flex items-center gap-2 transition-colors focus-visible:outline-2 focus-visible:outline-amber-400"
          >
            {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
            <span>{copied ? 'Enlace copiado' : 'Copiar enlace móvil'}</span>
          </button>

          {onOpenMobilePreview && (
            <button
              type="button"
              onClick={onOpenMobilePreview}
              className="min-h-[44px] px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-xs font-semibold text-slate-950 inline-flex items-center gap-2 transition-colors focus-visible:outline-2 focus-visible:outline-amber-300"
            >
              <Smartphone className="w-4 h-4" />
              <span>Abrir Vista Celular</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
