import { render } from 'solid-js/web';
import './dashboard.css';
import { App } from './App';

const root = document.getElementById('root');
if (root) {
  render(() => <App />, root);
}
