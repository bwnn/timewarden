import { mountPage } from '../ui/page';
import App from './App.svelte';

/** Tell the background the popup is open, again if the background restarts. */
function connect(): void {
    browser.runtime.connect().onDisconnect.addListener(connect);
}

connect();
mountPage(App);
