import { DaNangApp } from './App';

const container = document.getElementById('canvas-container') ?? document.getElementById('app') ?? document.body;
const app = new DaNangApp(container);
void app.init();

window.addEventListener('beforeunload', () => {
  app.dispose();
});
