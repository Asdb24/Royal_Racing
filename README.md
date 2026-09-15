# 🏆 Royal Racing - Horse Racing Ticketing & Knowledge Platform

Royal Racing is a full-stack web application designed for horse racing enthusiasts. It offers an end-to-end ticketing experience—from exploring prestigious international racing events, selecting seats via an interactive 270-seat grandstand map, to completing checkout and generating downloadable PDF invoices. The platform also includes a rich knowledge base featuring profiles of champion horses, world-class jockeys, and Hall of Fame legends, complete with user authentication and bilingual (English / Vietnamese) support.

Built with **pure Node.js** (zero external npm dependencies) and Vanilla JavaScript, the application is lightweight, fast, and runs out-of-the-box.

---

## 📋 Table of Contents

- [Features](#-features)
- [Tech Stack](#-tech-stack)
- [Project Structure](#-project-structure)
- [Prerequisites](#-prerequisites)
- [How to Start & Run](#-how-to-start--run)
  - [1. Quick Start](#1-quick-start)
  - [2. Using Custom Port](#2-using-custom-port)
  - [3. Static Preview (Offline Mode)](#3-static-preview-offline-mode)
- [Default Accounts & Testing](#-default-accounts--testing)
- [API Endpoints](#-api-endpoints)
- [Configuration & Data Storage](#-configuration--data-storage)
- [Documentation & Specifications](#-documentation--specifications)

---

## ✨ Features

- **🏇 Race Schedules & Live Countdowns:**
  - Real-time countdown timers to upcoming marquee races (Kentucky Derby, Royal Ascot, Arima Kinen, Japan Cup, etc.).
  - Detailed race specs: venue, date, distance, ticket price, and live seat inventory.
- **💺 Interactive 270-Seat Grandstand Map:**
  - Visual seat selection categorized by 3 tiers: **Standard**, **Gold**, and **Premium**.
  - Real-time seat locking, disabled states for already-booked seats, and cluster mapping.
- **💳 Simulated Checkout & Multi-Payment Support:**
  - Supports Visa / Mastercard, PayPal, and Bank Transfer with client-side field validation.
  - Cart management with instant seat reservation.
- **📄 Instant PDF Invoice Generation:**
  - Generates downloadable, beautifully styled PDF receipts upon purchase using `jsPDF`.
  - Invoices automatically adapt to the user's active language (English or Vietnamese).
- **👤 User Authentication & Profile Management:**
  - User registration and login (supports sign-in via email or display name).
  - Profile editing (display name, date of birth) and custom avatar uploads (stored in `publics/uploads/`).
  - Persistent state across reloads via `localStorage` and server-side `users.json`.
- **🌐 Bilingual Support (i18n):**
  - Seamless toggle between English (EN) and Vietnamese (VI) for all pages, modals, and PDF receipts.
- **📖 Verified Knowledge Base (Wiki):**
  - Dedicated pages for active champion horses, world-class jockeys, and historic Hall of Fame legends.

---

## 🛠️ Tech Stack

- **Backend:** Node.js (Pure standard libraries: `http`, `fs`, `path`, `url`, `child_process`) — **No external npm dependencies required!**
- **Frontend:** HTML5, CSS3 (Modern luxury theme, custom responsive grid, CSS variables), Vanilla JavaScript (ES6+).
- **Libraries (CDN):**
  - [jsPDF](https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js) for PDF invoice generation.
  - Google Fonts (`Be Vietnam Pro`, `Playfair Display`).
- **Data Persistence:** Local JSON file storage (`users.json`) & local uploads folder (`publics/uploads/`).

---

## 📁 Project Structure

```text
horseeeeeee-main/
├── docs/                                # Project documentation & handover files
│   ├── Royal-Racing-Specification.html  # Full functional specification (Báo cáo đặc tả)
│   ├── Royal-Racing-Ban-Giao.docx       # Project handover docx document
│   └── docx-src/                        # Extracted docx XML source files
├── publics/                             # Frontend client assets
│   ├── index.html                       # Home page (Hero, countdown, highlights)
│   ├── races.html                       # All races listing & ticket booking
│   ├── horses.html                      # Active champion horses catalog
│   ├── jockeys.html                     # Professional jockeys catalog
│   ├── hall-of-fame.html                # Hall of Fame legends catalog
│   ├── wiki.html                        # Racing wiki knowledge base
│   ├── styles.css                       # Global stylesheet & design system
│   ├── app.js                           # Core frontend application logic & i18n
│   └── uploads/                         # Stored user-uploaded avatar images
├── package.json                         # Node.js project manifest & scripts
├── README.md                            # Project documentation (this file)
├── server.js                            # Pure Node.js HTTP server & REST APIs
└── users.json                           # Persistent user accounts data store
```

---

## 📦 Prerequisites

Before running the project, make sure you have:
- **Node.js** (v14.0.0 or later recommended). You can verify by running:
  ```bash
  node -v
  ```
- Any modern web browser (Google Chrome, Microsoft Edge, Mozilla Firefox, Safari).
- **No `npm install` required** since the backend only relies on native Node.js core modules.

---

## 🚀 How to Start & Run

### 1. Quick Start

1. Open your terminal or PowerShell and navigate to the project directory:
   ```bash
   cd d:\Download\test\horseeeeeee-main
   ```

2. Start the local server:
   ```bash
   npm start
   ```
   *(Alternatively, run `node server.js` directly)*

3. The server will launch and **automatically open your default web browser** to:
   ```text
   http://localhost:3000
   ```
   If your browser doesn't open automatically, manually visit `http://localhost:3000`.

---

### 2. Using Custom Port

By default, the server runs on port `3000`. You can customize the port using the `PORT` environment variable:

- **Windows (PowerShell):**
  ```powershell
  $env:PORT=8080; node server.js
  ```
- **Windows (Command Prompt):**
  ```cmd
  set PORT=8080 && node server.js
  ```
- **macOS / Linux:**
  ```bash
  PORT=8080 node server.js
  ```

---

### 3. Static Preview (Offline Mode)

If you only wish to preview the static UI layout without running a server, you can open `publics/index.html` directly in your browser.

> ⚠️ **Note:** Dynamic features such as live countdowns, API data retrieval, account login/registration, interactive seat reservations, and PDF invoice generation require the Node.js server (`node server.js`) to be running.

---

## 🔐 Default Accounts & Testing

The repository comes pre-populated with a sample user in `users.json`:

| Field | Value |
| --- | --- |
| **Display Name** | `Tony Slean` |
| **Email** | `toansg05@gmail.com` |
| **Password** | `geionly` |

You can log in using either the email or the display name with the above password, or click **Sign up** in the header to register a brand-new user account.

---

## 🔌 API Endpoints

The server provides the following REST API endpoints:

| Method | Route | Description |
| --- | --- | --- |
| `GET` | `/api/featured-races` | Retrieve all scheduled races, prices, and booked seats |
| `GET` | `/api/ticket-tiers` | Retrieve ticket pricing tiers (Standard, Gold, Premium) |
| `GET` | `/api/horses` | Retrieve active champion race horses |
| `GET` | `/api/hall-of-fame` | Retrieve Hall of Fame horses |
| `GET` | `/api/jockeys` | Retrieve jockey statistics and profiles |
| `GET` | `/api/news` | Retrieve racing news articles |
| `POST` | `/api/register` | Register a new user account |
| `POST` | `/api/login` | Authenticate an existing user |
| `POST` | `/api/profile/update` | Update user display name and date of birth |
| `POST` | `/api/upload-avatar` | Upload base64-encoded user avatar image |
| `POST` | `/api/purchase` | Reserve seats and finalize ticket purchase |

---

## 💾 Configuration & Data Storage

- **User Accounts (`users.json`):** Holds registered accounts. If deleted, it will be automatically recreated as an empty array `[]` on server startup.
- **Uploaded Avatars (`publics/uploads/`):** Stores profile avatars uploaded via `/api/upload-avatar`. Automatically created on startup if missing.
- **Client State (`localStorage`):** Remembers active language choice (`en` or `vi`), current login session, and local cart state.

---

## 📑 Documentation & Specifications

Detailed project specifications and architectural notes are available in the [`docs/`](docs/) directory:
- [Royal Racing Specification (HTML)](docs/Royal-Racing-Specification.html)
- [Royal Racing Handover Report (DOCX)](docs/Royal-Racing-Ban-Giao.docx)
