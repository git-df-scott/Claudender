'use client';

import { useState } from 'react';

export default function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      setTimeout(() => setDone(false), 1600);
    } catch {
      // Clipboard blocked (e.g. insecure context) — leave the button as-is.
    }
  };

  return (
    <button className="copy" data-done={done} onClick={copy} aria-label={done ? 'Copied' : label}>
      {done ? 'Copied' : label}
    </button>
  );
}
