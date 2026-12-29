import { StrictMode } from 'react';
import type { Root } from 'react-dom/client';
import { TrialScreen } from './TrialScreen';

export function mountAudioTrial(root: Root): void {
  root.render(
    <StrictMode>
      <TrialScreen />
    </StrictMode>,
  );
}
