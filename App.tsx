import React, { useEffect } from 'react';
import { AppState, StatusBar } from 'react-native';
import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppDialogModal } from './src/components/AppDialogModal';
import { ErrorBoundary } from './src/components/ErrorBoundary';
import { UpdateModal } from './src/components/UpdateModal';
import AppNavigator from './src/navigation/AppNavigator';
import { markBundleBootSuccess } from './src/services/appUpdater';
import { useUpdaterStore } from './src/store/useUpdaterStore';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,
      gcTime: 30 * 60 * 1000,
      retry: 1,
      networkMode: 'offlineFirst',
    },
  },
});

function App() {
  // RN has no window focus event: tell React Query when the app returns to foreground
  useEffect(() => {
    const sub = AppState.addEventListener('change', status => {
      focusManager.setFocused(status === 'active');
    });
    return () => sub.remove();
  }, []);

  // Mark OTA bundle as stable and check for updates once on launch
  useEffect(() => {
    markBundleBootSuccess();
    const timer = setTimeout(() => {
      useUpdaterStore.getState().checkUpdate({ silent: true });
    }, 1500);
    return () => clearTimeout(timer);
  }, []);

  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <SafeAreaProvider>
          <StatusBar
            barStyle="dark-content"
            translucent
            backgroundColor="transparent"
          />
          <AppNavigator />
          <AppDialogModal />
          <UpdateModal />
        </SafeAreaProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}

export default App;