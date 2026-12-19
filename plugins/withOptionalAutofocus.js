const { withAndroidManifest } = require('expo/config-plugins');

// Override Google Play’s implied autofocus requirement so fixed-focus devices can install the app.
module.exports = (config) =>
  withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    const name = 'android.hardware.camera.autofocus';
    const features = (manifest['uses-feature'] ??= []);
    if (!features.some((f) => f.$['android:name'] === name)) {
      features.push({ $: { 'android:name': name, 'android:required': 'false' } });
    }
    return cfg;
  });
