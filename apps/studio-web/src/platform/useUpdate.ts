import { useRegisterSW } from 'virtual:pwa-register/react';
import { retryFailedUpdate } from './retry-update';

export type RegisterSW = () => {
  needRefresh: [boolean, (v: boolean) => void];
  updateServiceWorker: (reloadPage?: boolean) => Promise<void>;
};

const useDefaultRegister: RegisterSW = () => useRegisterSW({
  immediate: true,
  onRegisteredSW(_, registration) {
    if (registration) retryFailedUpdate(registration);
  },
});

export function useUpdate(register: RegisterSW = useDefaultRegister): {
  ready: boolean;
  update(): void;
  later(): void;
} {
  const { needRefresh, updateServiceWorker } = register();
  const [ready, setNeedRefresh] = needRefresh;

  return {
    ready,
    update() {
      void updateServiceWorker(true);
    },
    later() {
      setNeedRefresh(false);
    },
  };
}
