# Bilingual Edition Reader — R8 / ProGuard optimization rules

# Keep stack trace line numbers & annotations needed by Capacitor / WebView / Credential Manager
-keepattributes SourceFile,LineNumberTable,*Annotation*,Signature,InnerClasses,EnclosingMethod

# Keep all WebView @JavascriptInterface methods (AndroidNativeFileBridge + Capacitor bridges)
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class com.bilingualedition.reader.MainActivity$AndroidNativeFileBridge {
    *;
}

# Keep Capacitor core & plugin classes invoked reflectively via capacitor.plugins.json
-keep @com.getcapacitor.annotation.CapacitorPlugin public class * {
    @com.getcapacitor.annotation.PermissionCallback <methods>;
    @com.getcapacitor.annotation.ActivityCallback <methods>;
    @com.getcapacitor.annotation.Permission <methods>;
    @com.getcapacitor.PluginMethod public <methods>;
}
-keep public class * extends com.getcapacitor.Plugin { *; }
-keep class com.capacitorjs.plugins.** { *; }
-keep class com.getcapacitor.CapacitorWebView { *; }

# Keep AndroidX Credential Manager & Google Identity classes used for native Google Sign-In
-keep class androidx.credentials.** { *; }
-keep class com.google.android.libraries.identity.googleid.** { *; }
