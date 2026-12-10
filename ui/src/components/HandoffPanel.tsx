import React, { useEffect, useState } from "react";
import { ClipboardCopy, Download, FileText } from "lucide-react";

interface TemplateOption {
  id: string;
  name: string;
  description: string;
}

interface HandoffResponse {
  serviceType: { id: string; name: string; description: string };
  venueSource: "profile" | "defaults";
  parts: string[];
  totalChars: number;
  withinLimit: boolean;
}

/**
 * "Copy for AI": builds a handoff prompt (schema guide + venue + service type)
 * that a user pastes into a frontier chat model together with a handwritten plan.
 */
export const HandoffPanel: React.FC<{ className?: string }> = ({ className = "" }) => {
  const [templates, setTemplates] = useState<TemplateOption[]>([]);
  const [serviceId, setServiceId] = useState<string>("messu");
  const [handoff, setHandoff] = useState<HandoffResponse | null>(null);
  const [status, setStatus] = useState<string>("");
  const [open, setOpen] = useState<boolean>(true);

  useEffect(() => {
    fetch("/api/v1/templates")
      .then((r) => r.json())
      .then((data: TemplateOption[]) => {
        setTemplates(data);
        if (data.length && !data.some((t) => t.id === serviceId)) setServiceId(data[0].id);
      })
      .catch(() => setStatus("Palvelutyyppien lataus epäonnistui"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!serviceId) return;
    fetch(`/api/v1/handoff?service=${encodeURIComponent(serviceId)}`)
      .then((r) => r.json())
      .then((data: HandoffResponse) => setHandoff(data))
      .catch(() => setHandoff(null));
  }, [serviceId]);

  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setStatus(`${label} kopioitu leikepöydälle`);
    } catch {
      setStatus("Leikepöydälle kopiointi ei onnistunut");
    }
  };

  const download = async () => {
    const res = await fetch(`/api/v1/handoff?service=${encodeURIComponent(serviceId)}&format=markdown`);
    if (!res.ok) {
      setStatus("Lataus epäonnistui");
      return;
    }
    const blob = new Blob([await res.text()], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `pirundown-handoff-${serviceId}.md`;
    link.click();
    URL.revokeObjectURL(url);
    setStatus("Ladattu pirundown-handoff .md");
  };

  const parts = handoff?.parts ?? [];

  return (
    <div className={`rounded-lg bg-surface-container-high p-3 text-xs space-y-2 ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between font-semibold text-on-surface"
      >
        <span className="flex items-center gap-1.5">
          <FileText size={14} /> Kopioi ulkoiselle AI:lle
        </span>
        <span className="text-on-surface-variant">{open ? "−" : "+"}</span>
      </button>

      {open && (
        <>
          <p className="text-on-surface-variant">
            Kopioi ohje ja venueen tiedot ChatGPT:hen tai Copilotiin, liitä perään käsin kirjoitettu jumalanpalveluksen suunnitelma ja pyydä tiedosto.
          </p>

          <label className="block">
            <span className="block mb-1 text-on-surface-variant">Palvelutyyppi</span>
            <select
              value={serviceId}
              onChange={(e) => setServiceId(e.target.value)}
              className="w-full rounded bg-surface-container-highest px-2 py-1"
            >
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>

          {handoff && (
            <p className="text-on-surface-variant">
              {handoff.totalChars.toLocaleString("fi-FI")} merkkiä · {parts.length} {parts.length === 1 ? "osa" : "osaa"}
              {handoff.venueSource === "defaults" && " · oletusvenue (venue-profiilia ei ole asetettu)"}
            </p>
          )}
          {handoff && !handoff.withinLimit && (
            <p className="text-error">Osa on yli 12 000 merkin. Lyhennä venue-profiilia ennen kopiointia.</p>
          )}

          <div className="flex flex-wrap gap-1.5">
            {parts.length <= 1 ? (
              <button
                type="button"
                disabled={!parts.length}
                onClick={() => copy(parts.join("\n\n"), "Ohje")}
                className="flex items-center gap-1 rounded bg-primary px-2 py-1 text-on-primary disabled:opacity-50"
              >
                <ClipboardCopy size={13} /> Kopioi leikepöydälle
              </button>
            ) : (
              parts.map((part, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => copy(part, `Osa ${i + 1}`)}
                  className="flex items-center gap-1 rounded bg-primary px-2 py-1 text-on-primary"
                >
                  <ClipboardCopy size={13} /> Kopioi osa {i + 1}
                </button>
              ))
            )}
            <button
              type="button"
              onClick={download}
              className="flex items-center gap-1 rounded bg-surface-container-highest px-2 py-1"
            >
              <Download size={13} /> Lataa .md
            </button>
          </div>

          {status && <p className="text-on-surface-variant">{status}</p>}
        </>
      )}
    </div>
  );
};
