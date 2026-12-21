# WhatsApp chatbot setup

The site’s WhatsApp button opens a chat with `+94 740 847 102`. Automated replies are handled by the API server through the WhatsApp Business Platform (Cloud API).

## Configure Meta

1. Set up a Meta app with the WhatsApp product and connect the WhatsApp Business phone number.
2. Deploy the API server at a public HTTPS URL.
3. Configure the Meta webhook callback URL as `https://<your-api-host>/api/whatsapp/webhook`.
4. Set the webhook verify token to the same value as `WHATSAPP_VERIFY_TOKEN`, then subscribe the app to the `messages` webhook field.
5. Add the environment variables below to the API server’s deployment environment. Use a supported Graph API version for your Meta app.

```text
WHATSAPP_PHONE_NUMBER_ID=<Meta phone number ID>
WHATSAPP_ACCESS_TOKEN=<server-side access token>
WHATSAPP_VERIFY_TOKEN=<a private random verification string>
WHATSAPP_APP_SECRET=<Meta app secret>
WHATSAPP_GRAPH_API_VERSION=<supported version, for example vNN.N>
```

Never put the access token, app secret, or verification token in frontend code or commit them to the repository. The server verifies Meta’s `X-Hub-Signature-256` header against the raw request body before processing webhook events.

## Behavior and data handling

The bot answers basic questions about services, location and pricing. It can also collect a visitor’s name, service interest and a short project description in the WhatsApp conversation. It does not write lead details to a project database. Conversation state is held in server memory for up to 30 minutes and is lost if the API server restarts; use a database or CRM integration before relying on durable lead tracking or running multiple server instances.

The chatbot is rule-based and replies in text. It does not make up fixed prices, process bookings, or provide an AI-generated answer. Visitors can send `STOP` to pause automated replies and `START` to resume them.

## Contact form email

The website posts contact form submissions to `POST /api/contact`. The API sends the enquiry through Gmail SMTP to `cyberlionai@gmail.com`; the visitor’s address is included as `Reply-To`, so replies go back to them. Email is sent by the API server, not from the visitor’s email app.

1. Enable 2-Step Verification on the Gmail account that will send the messages.
2. Create a Google App Password for that account. Do not use the account’s normal password.
3. Configure these variables in the API server’s private environment:

```text
GMAIL_USER=cyberlionai@gmail.com
GMAIL_APP_PASSWORD=<Google App Password>
```

The SMTP defaults are `smtp.gmail.com:465`. To override them, set `GMAIL_SMTP_HOST` and `GMAIL_SMTP_PORT`. Keep all credentials server-side, do not commit them, and rotate the App Password if it is exposed. The contact route limits each client IP to five submissions per 15 minutes.

## Local API server

Copy `.env.example` to `.env`, replace the placeholder with a real Google App Password, build the API server, then run `npm run start` from this folder. The start script loads `.env` when present; environment variables already set by the shell or hosting platform take precedence. For local website development, start the API server on port `5000` and the Vite website on its configured port; set `API_SERVER_URL` in the Vite process if the API runs on a different host or port. In production, configure the environment variables in the hosting platform and route `/api` requests from the website’s origin to the API server, or configure the platform with an equivalent same-origin reverse proxy. The Meta callback must also be reachable over HTTPS; a local development server alone cannot receive production webhooks.
