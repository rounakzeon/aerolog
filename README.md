# AeroLog S24 — GitHub Pages & Automatic Gmail Scan Setup

## 1. Deploy to GitHub Pages (2 minutes)
1. Create a new GitHub repository (e.g. `aerolog-s24`).
2. Upload all files from this folder (`index.html`, `manifest.json`, `icon.svg`, `sw.js`) to the repository root and commit.
3. Go to **Settings → Pages → Build and deployment**, set **Source** to `Deploy from a branch`, select `main` / `/ (root)`, and click **Save**.
4. Your live HTTPS URL will be `https://<your-github-username>.github.io/aerolog-s24/`.

## 2. Enable Automatic Gmail Scanning for Any Email ID
1. Open [Google Cloud Console](https://console.cloud.google.com/) and create a free project (e.g. `AeroLog`).
2. Go to **APIs & Services → Library** and enable **Gmail API**.
3. Go to **APIs & Services → OAuth consent screen**, choose **External**, fill in app name (`AeroLog`), and under **Test users**, add every Gmail ID you want to scan automatically.
4. Go to **APIs & Services → Credentials → Create Credentials → OAuth client ID → Web application**.
5. Under **Authorized JavaScript origins**, add `https://<your-github-username>.github.io` (no trailing slash).
6. Copy the generated **Client ID** (`...apps.googleusercontent.com`), open your GitHub Pages URL on your **Samsung Galaxy S24 Ultra**, go to **Scan Email**, paste the Client ID, and tap **Connect & Auto-Scan Another Email ID**.

## 3. Install as an App on Samsung Galaxy S24 Ultra
Open your GitHub Pages URL in **Chrome** or **Samsung Internet**, tap the menu (`⋮` or `≡`), and select **Install app** (or **Add page to Home screen**). AeroLog will install with its own icon and run full-screen like a native Android app.
