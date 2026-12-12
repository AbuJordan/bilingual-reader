package com.bilingualedition.reader;

import android.content.Context;
import android.util.Log;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Enumeration;
import java.util.Locale;

/**
 * Lightweight, local-network-only HTTP server for transferring .be / .epub / .zip books
 * directly from a PC or phone browser to Bilingual Edition Reader over home Wi-Fi.
 * Zero cloud upload, zero storage permissions required.
 */
public class LocalWifiTransferServer {
    private static final String TAG = "WifiTransferServer";

    public interface FileReceivedListener {
        void onFileReceived(String displayName, String cachePath, String absolutePath, long sizeBytes);
    }

    private final Context context;
    private final FileReceivedListener listener;
    private volatile boolean running = false;
    private ServerSocket serverSocket;
    private Thread acceptThread;
    private int boundPort = -1;
    private String boundIp = "";

    public LocalWifiTransferServer(Context context, FileReceivedListener listener) {
        this.context = context.getApplicationContext();
        this.listener = listener;
    }

    public synchronized boolean isRunning() {
        return running && serverSocket != null && !serverSocket.isClosed();
    }

    public synchronized String getUrl() {
        if (!isRunning() || boundIp.isEmpty() || boundPort <= 0) return "";
        return "http://" + boundIp + ":" + boundPort;
    }

    public synchronized String getIp() {
        return boundIp;
    }

    public synchronized int getPort() {
        return boundPort;
    }

    public synchronized String start() throws IOException {
        if (isRunning()) {
            return getUrl();
        }
        String ip = detectLocalWifiIp();
        if (ip == null || ip.isEmpty()) {
            throw new IOException("No active Wi-Fi connection detected. Connect this device to Wi-Fi and try again.");
        }

        ServerSocket ss = null;
        int chosenPort = -1;
        for (int port = 8765; port <= 8775; port++) {
            try {
                ServerSocket candidate = new ServerSocket();
                candidate.setReuseAddress(true);
                candidate.bind(new java.net.InetSocketAddress(port));
                ss = candidate;
                chosenPort = port;
                break;
            } catch (IOException ignored) {}
        }
        if (ss == null) {
            throw new IOException("Could not open a local Wi-Fi transfer port (8765-8775).");
        }

        this.serverSocket = ss;
        this.boundIp = ip;
        this.boundPort = chosenPort;
        this.running = true;

        this.acceptThread = new Thread(new Runnable() {
            @Override
            public void run() {
                acceptLoop();
            }
        }, "BE-WifiTransfer-Accept");
        this.acceptThread.setDaemon(true);
        this.acceptThread.start();

        return getUrl();
    }

    public synchronized void stop() {
        running = false;
        if (serverSocket != null) {
            try {
                serverSocket.close();
            } catch (Throwable ignored) {}
            serverSocket = null;
        }
        boundPort = -1;
        boundIp = "";
    }

    private void acceptLoop() {
        while (running && serverSocket != null && !serverSocket.isClosed()) {
            try {
                final Socket client = serverSocket.accept();
                client.setSoTimeout(120000);
                Thread worker = new Thread(new Runnable() {
                    @Override
                    public void run() {
                        handleClient(client);
                    }
                }, "BE-WifiTransfer-Client");
                worker.setDaemon(true);
                worker.start();
            } catch (IOException e) {
                if (running) {
                    Log.w(TAG, "Accept error: " + e.getMessage());
                }
            }
        }
    }

    private void handleClient(Socket socket) {
        try {
            BufferedInputStream in = new BufferedInputStream(socket.getInputStream(), 32768);
            OutputStream out = socket.getOutputStream();

            String requestLine = readAsciiLine(in);
            if (requestLine == null || requestLine.isEmpty()) {
                return;
            }
            String[] parts = requestLine.split(" ");
            if (parts.length < 2) {
                writeResponse(out, 400, "text/plain; charset=utf-8", "Bad Request");
                return;
            }
            String method = parts[0].toUpperCase(Locale.US);
            String rawTarget = parts[1];

            long contentLength = -1L;
            String headerFilename = null;
            String line;
            while ((line = readAsciiLine(in)) != null && !line.isEmpty()) {
                int colon = line.indexOf(':');
                if (colon > 0) {
                    String name = line.substring(0, colon).trim().toLowerCase(Locale.US);
                    String val = line.substring(colon + 1).trim();
                    if ("content-length".equals(name)) {
                        try { contentLength = Long.parseLong(val); } catch (NumberFormatException ignored) {}
                    } else if ("x-file-name".equals(name)) {
                        try { headerFilename = URLDecoder.decode(val, "UTF-8"); } catch (Exception e) { headerFilename = val; }
                    }
                }
            }

            if ("OPTIONS".equals(method)) {
                writeResponse(out, 204, "text/plain", "");
                return;
            }

            String path = rawTarget;
            String query = "";
            int qIdx = rawTarget.indexOf('?');
            if (qIdx >= 0) {
                path = rawTarget.substring(0, qIdx);
                query = rawTarget.substring(qIdx + 1);
            }

            if ("GET".equals(method) && ("/".equals(path) || "/index.html".equals(path))) {
                writeResponse(out, 200, "text/html; charset=utf-8", buildUploadHtml());
                return;
            }

            if ("POST".equals(method) && "/upload".equals(path)) {
                handleUpload(in, out, query, headerFilename, contentLength);
                return;
            }

            writeResponse(out, 404, "text/plain; charset=utf-8", "Not Found");
        } catch (Throwable t) {
            Log.w(TAG, "Client handler error", t);
        } finally {
            try { socket.close(); } catch (Throwable ignored) {}
        }
    }

    private void handleUpload(BufferedInputStream in, OutputStream out, String query, String headerFilename, long contentLength) throws IOException {
        if (contentLength <= 0) {
            writeResponse(out, 400, "application/json; charset=utf-8", "{\"ok\":false,\"error\":\"Empty upload or missing Content-Length\"}");
            return;
        }
        // Cap at 512 MB for large synced-audiobook .be files
        if (contentLength > 536870912L) {
            writeResponse(out, 413, "application/json; charset=utf-8", "{\"ok\":false,\"error\":\"File exceeds 512 MB limit\"}");
            return;
        }

        String rawName = extractQueryParam(query, "name");
        if ((rawName == null || rawName.trim().isEmpty()) && headerFilename != null) {
            rawName = headerFilename;
        }
        if (rawName == null || rawName.trim().isEmpty()) {
            rawName = "uploaded_book.be";
        }
        rawName = rawName.trim();
        int slash = Math.max(rawName.lastIndexOf('/'), rawName.lastIndexOf('\\'));
        if (slash >= 0) rawName = rawName.substring(slash + 1);
        if (rawName.isEmpty()) rawName = "uploaded_book.be";

        String safeDiskName = System.currentTimeMillis() + "_" + rawName.replaceAll("[^a-zA-Z0-9._-]", "_");
        File importsDir = new File(context.getCacheDir(), "incoming_imports");
        if (!importsDir.exists()) importsDir.mkdirs();
        File outFile = new File(importsDir, safeDiskName);

        long remaining = contentLength;
        long written = 0L;
        byte[] buf = new byte[32768];
        FileOutputStream fos = new FileOutputStream(outFile);
        try {
            while (remaining > 0) {
                int toRead = (int) Math.min(buf.length, remaining);
                int n = in.read(buf, 0, toRead);
                if (n == -1) break;
                fos.write(buf, 0, n);
                remaining -= n;
                written += n;
            }
            fos.flush();
        } finally {
            try { fos.close(); } catch (Throwable ignored) {}
        }

        if (written <= 0 || written < contentLength) {
            outFile.delete();
            writeResponse(out, 400, "application/json; charset=utf-8", "{\"ok\":false,\"error\":\"Upload interrupted before completion\"}");
            return;
        }

        if (listener != null) {
            listener.onFileReceived(rawName, "incoming_imports/" + safeDiskName, outFile.getAbsolutePath(), written);
        }

        String escapedName = rawName.replace("\\", "\\\\").replace("\"", "\\\"");
        String json = "{\"ok\":true,\"fileName\":\"" + escapedName + "\",\"size\":" + written + "}";
        writeResponse(out, 200, "application/json; charset=utf-8", json);
    }

    private static String extractQueryParam(String query, String key) {
        if (query == null || query.isEmpty()) return null;
        String[] pairs = query.split("&");
        for (String pair : pairs) {
            int eq = pair.indexOf('=');
            if (eq > 0 && key.equals(pair.substring(0, eq))) {
                try {
                    return URLDecoder.decode(pair.substring(eq + 1), "UTF-8");
                } catch (Exception e) {
                    return pair.substring(eq + 1);
                }
            }
        }
        return null;
    }

    private static String readAsciiLine(InputStream in) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream(128);
        int prev = -1;
        int b;
        while ((b = in.read()) != -1) {
            if (b == '\n') {
                byte[] bytes = bos.toByteArray();
                int len = bytes.length;
                if (len > 0 && bytes[len - 1] == '\r') len--;
                return new String(bytes, 0, len, StandardCharsets.US_ASCII);
            }
            bos.write(b);
            if (bos.size() > 8192) {
                throw new IOException("Header line too long");
            }
            prev = b;
        }
        if (bos.size() == 0 && prev == -1) return null;
        return new String(bos.toByteArray(), StandardCharsets.US_ASCII);
    }

    private static void writeResponse(OutputStream out, int status, String contentType, String body) throws IOException {
        byte[] bodyBytes = body != null ? body.getBytes(StandardCharsets.UTF_8) : new byte[0];
        String reason = status == 200 ? "OK" : status == 204 ? "No Content" : status == 400 ? "Bad Request" : status == 413 ? "Payload Too Large" : "Not Found";
        String headers =
            "HTTP/1.1 " + status + " " + reason + "\r\n" +
            "Content-Type: " + contentType + "\r\n" +
            "Content-Length: " + bodyBytes.length + "\r\n" +
            "Access-Control-Allow-Origin: *\r\n" +
            "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n" +
            "Access-Control-Allow-Headers: Content-Type, X-File-Name\r\n" +
            "Connection: close\r\n\r\n";
        out.write(headers.getBytes(StandardCharsets.US_ASCII));
        if (bodyBytes.length > 0) {
            out.write(bodyBytes);
        }
        out.flush();
    }

    public static String detectLocalWifiIp() {
        String fallback = null;
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            while (ifaces != null && ifaces.hasMoreElements()) {
                NetworkInterface nif = ifaces.nextElement();
                if (nif == null || !nif.isUp() || nif.isLoopback() || nif.isVirtual()) continue;
                String name = nif.getName() != null ? nif.getName().toLowerCase(Locale.US) : "";
                boolean isWifiName = name.startsWith("wlan") || name.startsWith("wifi") || name.startsWith("eth") || name.startsWith("ap");
                Enumeration<InetAddress> addrs = nif.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress addr = addrs.nextElement();
                    if (addr instanceof Inet4Address && !addr.isLoopbackAddress() && addr.isSiteLocalAddress()) {
                        String ip = addr.getHostAddress();
                        if (isWifiName) return ip;
                        if (fallback == null) fallback = ip;
                    }
                }
            }
        } catch (Throwable t) {
            Log.w(TAG, "IP detection warning", t);
        }
        return fallback;
    }

    private static String buildUploadHtml() {
        return "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"UTF-8\">" +
            "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">" +
            "<title>Bilingual Edition — Local Wi-Fi Transfer</title>" +
            "<style>" +
            "*{box-sizing:border-box;margin:0;padding:0}" +
            "body{background:#F7F5F0;color:#18181B;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;padding:32px 20px;line-height:1.55}" +
            ".wrap{max-width:600px;margin:0 auto}" +
            ".head{padding-bottom:18px;border-bottom:2px solid #18181B;margin-bottom:24px}" +
            ".kicker{font-size:12px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:#B44B2A;margin-bottom:6px}" +
            "h1{font-family:Georgia,serif;font-size:28px;font-weight:600;margin-bottom:6px}" +
            ".sub{font-size:14px;color:#52525B}" +
            ".drop{border:2px dashed #18181B;background:#EFECE4;padding:42px 20px;text-align:center;cursor:pointer;margin-bottom:18px}" +
            ".drop.over{background:#E6E1D6;border-color:#B44B2A}" +
            ".btn{display:inline-block;margin-top:14px;padding:11px 20px;background:#B44B2A;color:#fff;font-weight:700;font-size:14px;border:none;cursor:pointer}" +
            ".list{border-top:1px solid #D8D3C8}" +
            ".item{padding:12px 0;border-bottom:1px solid #D8D3C8;font-size:14px}" +
            ".bar-wrap{height:6px;background:#D8D3C8;margin-top:6px}" +
            ".bar{height:100%;background:#B44B2A;width:0%;transition:width .12s}" +
            ".ok{color:#1E4D3B;font-weight:700}.err{color:#B44B2A;font-weight:700}" +
            "</style></head><body><div class=\"wrap\">" +
            "<div class=\"head\"><div class=\"kicker\">Local Wi-Fi Only &middot; Zero Cloud Upload</div>" +
            "<h1>Send Books to Bilingual Edition</h1>" +
            "<p class=\"sub\">Drop <strong>.be</strong>, <strong>.epub</strong>, or <strong>.zip</strong> files below to transfer them directly to your Android / E-Ink Library over your home Wi-Fi.</p></div>" +
            "<div class=\"drop\" id=\"drop\"><div><strong>Drag &amp; drop book files here</strong></div>" +
            "<div style=\"font-size:13px;color:#52525B;margin-top:4px\">Files go straight to your device &mdash; nothing is uploaded to external servers.</div>" +
            "<button class=\"btn\" type=\"button\" id=\"pickBtn\">Choose Book Files</button>" +
            "<input type=\"file\" id=\"fileInput\" multiple accept=\".be,.epub,.zip,.mobi\" style=\"display:none\"></div>" +
            "<div class=\"list\" id=\"list\"></div></div>" +
            "<script>" +
            "var drop=document.getElementById('drop'),inp=document.getElementById('fileInput'),list=document.getElementById('list');" +
            "document.getElementById('pickBtn').onclick=function(){inp.click();};" +
            "drop.ondragover=function(e){e.preventDefault();drop.classList.add('over');};" +
            "drop.ondragleave=function(){drop.classList.remove('over');};" +
            "drop.ondrop=function(e){e.preventDefault();drop.classList.remove('over');handleFiles(e.dataTransfer.files);};" +
            "inp.onchange=function(){handleFiles(inp.files);inp.value='';};" +
            "function handleFiles(files){for(var i=0;i<files.length;i++){uploadOne(files[i]);}}" +
            "function uploadOne(file){" +
            "var row=document.createElement('div');row.className='item';" +
            "var label=document.createElement('div');label.textContent=file.name+' ('+(file.size/1048576).toFixed(1)+' MB) — Sending...';" +
            "var bw=document.createElement('div');bw.className='bar-wrap';var b=document.createElement('div');b.className='bar';bw.appendChild(b);" +
            "row.appendChild(label);row.appendChild(bw);list.prepend(row);" +
            "var xhr=new XMLHttpRequest();xhr.open('POST','/upload?name='+encodeURIComponent(file.name),true);" +
            "xhr.setRequestHeader('X-File-Name',encodeURIComponent(file.name));" +
            "xhr.upload.onprogress=function(e){if(e.lengthComputable){var p=Math.round(e.loaded/e.total*100);b.style.width=p+'%';label.textContent=file.name+' — '+p+'%';}};" +
            "xhr.onload=function(){if(xhr.status===200){b.style.width='100%';label.innerHTML='<span class=\"ok\">&#10003; Sent &amp; importing: '+file.name+'</span>';}else{label.innerHTML='<span class=\"err\">Failed ('+xhr.status+'): '+file.name+'</span>';}};" +
            "xhr.onerror=function(){label.innerHTML='<span class=\"err\">Connection lost — keep Wi-Fi Transfer open on your device.</span>';};" +
            "xhr.send(file);}" +
            "</script></body></html>";
    }
}
