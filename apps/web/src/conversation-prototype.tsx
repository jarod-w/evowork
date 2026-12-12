import { createRoot } from 'react-dom/client';
import { TOKENS_CSS } from '@evowork/tokens';
import { BrandMark } from './components.js';
import { AdminConversationsDemo } from './screens/admin-conversations-demo.js';
import './app.css';

const theme = document.createElement('style');
theme.textContent = TOKENS_CSS;
document.head.append(theme);

createRoot(document.getElementById('root')!).render(
  <div className="ew-web ew-prototype">
    <header className="ew-header">
      <BrandMark />
      <strong>EvoWork</strong>
      <span className="ew-badge">管理端</span>
      <span className="ew-muted">/</span>
      <h1>对话审计</h1>
    </header>
    <main className="ew-body">
      <AdminConversationsDemo />
    </main>
  </div>,
);
