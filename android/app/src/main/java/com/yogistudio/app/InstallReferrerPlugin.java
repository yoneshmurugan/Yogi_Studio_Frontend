package com.yogistudio.app;

import com.android.installreferrer.api.InstallReferrerClient;
import com.android.installreferrer.api.InstallReferrerStateListener;
import com.android.installreferrer.api.ReferrerDetails;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Capacitor plugin exposing Google Play Install Referrer details once per install
 * so deferred QR deep-link parameters survive Play Store installation.
 */
@CapacitorPlugin(name = "InstallReferrer")
public class InstallReferrerPlugin extends Plugin {

    @PluginMethod
    public void getReferrer(PluginCall call) {
        InstallReferrerClient referrerClient = InstallReferrerClient.newBuilder(getContext()).build();
        AtomicBoolean settled = new AtomicBoolean(false);

        try {
            referrerClient.startConnection(new InstallReferrerStateListener() {
                @Override
                public void onInstallReferrerSetupFinished(int responseCode) {
                    if (!settled.compareAndSet(false, true)) {
                        try {
                            referrerClient.endConnection();
                        } catch (Exception ignored) {}
                        return;
                    }

                    JSObject result = new JSObject();
                    try {
                        if (responseCode == InstallReferrerClient.InstallReferrerResponse.OK) {
                            ReferrerDetails details = referrerClient.getInstallReferrer();
                            String referrer = details != null ? details.getInstallReferrer() : null;
                            result.put("referrer", referrer != null ? (Object) referrer : JSObject.NULL);
                        } else {
                            result.put("referrer", JSObject.NULL);
                            result.put("responseCode", responseCode);
                        }
                        call.resolve(result);
                    } catch (Exception ex) {
                        result.put("referrer", JSObject.NULL);
                        call.resolve(result);
                    } finally {
                        try {
                            referrerClient.endConnection();
                        } catch (Exception ignored) {}
                    }
                }

                @Override
                public void onInstallReferrerServiceDisconnected() {
                    if (settled.compareAndSet(false, true)) {
                        JSObject result = new JSObject();
                        result.put("referrer", JSObject.NULL);
                        call.resolve(result);
                    }
                }
            });
        } catch (Exception ex) {
            if (settled.compareAndSet(false, true)) {
                JSObject result = new JSObject();
                result.put("referrer", JSObject.NULL);
                call.resolve(result);
            }
        }
    }
}
