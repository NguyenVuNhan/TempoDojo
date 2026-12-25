import { useEffect, useId, useRef, useState } from 'react';

/** Shows a new activation code, the only time anyone can see it. */
export function CodePanel({ name, code }: { name: string; code: string }) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => setCopied(false), [code]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  };

  return (
    <div className="link-panel" role="status">
      <p>{`Send this code to ${name}. It works on up to 5 devices. You can't see it again.`}</p>
      <label htmlFor={id}>Code</label>
      <input ref={inputRef} id={id} type="text" readOnly value={code} />
      <button type="button" onClick={() => void copy()}>
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}
