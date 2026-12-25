# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
# বাংলা মন্তব্য: রিলিজ R8 মিনিফিকেশনে অ্যান্ড্রয়েড ভয়েস ব্রিজের @JavascriptInterface মেথড অক্ষুণ্ণ রাখা হচ্ছে
-keepattributes JavascriptInterface
-keepclassmembers class com.supremeai.desktop.SupremeAiAndroidVoiceBridge {
    @android.webkit.JavascriptInterface <methods>;
    public *;
}

# বাংলা মন্তব্য (OA-007): রিলিজ R8 মিনিফিকেশনে অ্যান্ড্রয়েড ডিভাইস নোটিফিকেশন ব্রিজের @JavascriptInterface মেথড অক্ষুণ্ণ রাখা হচ্ছে
-keepclassmembers class com.supremeai.desktop.SupremeAiAndroidDeviceBridge {
    @android.webkit.JavascriptInterface <methods>;
    public *;
}

# Uncomment this to preserve the line number information for
# debugging stack traces.
#-keepattributes SourceFile,LineNumberTable

# If you keep the line number information, uncomment this to
# hide the original source file name.
#-renamesourcefileattribute SourceFile