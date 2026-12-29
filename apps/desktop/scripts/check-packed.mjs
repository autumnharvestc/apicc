import {join} from 'node:path';
import {desktopMetadata} from '../../../scripts/release-inventory.mjs';

// Check the assembled archive, including when electron-builder is run directly.
export default function checkPacked({appOutDir,electronPlatformName}) {
  if(electronPlatformName==='win32') desktopMetadata(join(appOutDir,'resources','app.asar'));
}
