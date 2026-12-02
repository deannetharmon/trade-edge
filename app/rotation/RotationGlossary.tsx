'use client';
// app/rotation/RotationGlossary.tsx
//
// ROTATION-0016 -- the words this page uses, in plain language, one tap away. Collapsed by default.

import { GLOSSARY } from '@/lib/rotation/rotationPlain';

export function RotationGlossary() {
  return (
    <details className="mt-2 text-xs text-white/60" data-testid="rotation-glossary">
      <summary className="cursor-pointer">What do these words mean?</summary>
      <dl className="mt-1 space-y-1">{GLOSSARY.map(g => <div key={g.term}><dt className="inline font-semibold text-white/80">{g.term}: </dt><dd className="inline">{g.meaning}</dd></div>)}</dl>
    </details>
  );
}
