// The app's one native Android plugin (KlgNativePlugin.java): alerts, printer,
// live location. Registered once here; registering it in every service made
// Capacitor warn "KlgNative already registered".
import { registerPlugin } from '@capacitor/core';

export const KlgNative = registerPlugin('KlgNative');
