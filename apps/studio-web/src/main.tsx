import './styles.css';
import { StrictMode } from 'react';
import * as ReactDOM from 'react-dom/client';
import App from './app/app';
import { requestPersistentStorage } from '@tempodojo/storage';
import { isAudioTrialSearch } from './trial/route';

const root = ReactDOM.createRoot(
  document.getElementById('root') as HTMLElement,
);

if (isAudioTrialSearch(window.location.search)) {
  void import('./trial/mount').then(({ mountAudioTrial }) => mountAudioTrial(root));
} else {
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void requestPersistentStorage();
