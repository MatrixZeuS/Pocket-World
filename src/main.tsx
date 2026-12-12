import React, { Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

const AssetStudioPage = lazy(() => import('./asset-studio/AssetStudioPage.tsx'));

const isAssetStudio =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('assets') === '1';

createRoot(document.getElementById('root')!).render(
  isAssetStudio ? (
    <Suspense
      fallback={
        <div className="fixed inset-0 flex items-center justify-center bg-slate-50 text-slate-600 text-sm">
          Loading Asset Studio...
        </div>
      }
    >
      <AssetStudioPage />
    </Suspense>
  ) : (
    <App />
  )
);
