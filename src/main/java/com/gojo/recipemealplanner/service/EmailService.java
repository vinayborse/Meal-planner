package com.gojo.recipemealplanner.service;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.stereotype.Service;

import javax.naming.CommunicationException;
import javax.naming.NameNotFoundException;
import javax.naming.NamingException;
import javax.naming.directory.Attribute;
import javax.naming.directory.Attributes;
import javax.naming.directory.DirContext;
import javax.naming.directory.InitialDirContext;
import java.util.Hashtable;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

@Service
public class EmailService {

    private static final Logger logger = LoggerFactory.getLogger(EmailService.class);

    private static final Pattern EMAIL_PATTERN =
            Pattern.compile("^[A-Za-z0-9._%+\\-]+@[A-Za-z0-9.\\-]+\\.[A-Za-z]{2,}$");

    private static final Set<String> COMMON_TYPO_DOMAINS = Set.of(
            "gamil.com", "gmial.com", "gnail.com", "gmaill.com", "gmail.co", "gmail.con",
            "yaho.com", "yahooo.com", "yhoo.com", "hotmal.com", "hotnail.com",
            "outlok.com", "outllok.com", "iclod.com"
    );

    public record ValidationResult(boolean valid, String cleanEmail, String message) {}

    @Autowired(required = false)
    private JavaMailSender mailSender;

    @Value("${spring.mail.username:}")
    private String mailUsername;

    @Value("${spring.mail.password:}")
    private String mailPassword;

    private final Map<String, Boolean> dnsCache = new ConcurrentHashMap<>();
    private final ExecutorService mailExecutor = Executors.newFixedThreadPool(2, r -> {
        Thread t = new Thread(r, "email-dispatch");
        t.setDaemon(true);
        return t;
    });

    public boolean isConfigured() {
        return mailSender != null
                && mailUsername != null && !mailUsername.trim().isEmpty()
                && !mailUsername.contains("your-email@")
                && mailPassword != null && !mailPassword.trim().isEmpty()
                && !mailPassword.contains("your-16-char-app-password");
    }

    /**
     * Validates email syntax, rejects common typos/@local placeholders, and checks DNS MX/A records
     * so fake or unreachable domains are flagged immediately.
     */
    public ValidationResult validateEmailAddress(String rawEmail) {
        if (rawEmail == null || rawEmail.trim().isEmpty()) {
            return new ValidationResult(false, "", "Email address is required.");
        }

        String clean = rawEmail.trim().toLowerCase();
        if (clean.length() > 254 || !EMAIL_PATTERN.matcher(clean).matches()) {
            return new ValidationResult(false, clean, "Invalid email format (example: name@gmail.com).");
        }

        int atIdx = clean.indexOf('@');
        String local = clean.substring(0, atIdx);
        String domain = clean.substring(atIdx + 1);

        if (local.startsWith(".") || local.endsWith(".") || local.contains("..")
                || domain.startsWith(".") || domain.endsWith(".") || domain.contains("..")) {
            return new ValidationResult(false, clean, "Invalid email address syntax.");
        }

        if (domain.equals("local") || domain.endsWith(".local")) {
            return new ValidationResult(false, clean, "Please use a real email address (not @local).");
        }

        if (COMMON_TYPO_DOMAINS.contains(domain)) {
            return new ValidationResult(false, clean,
                    "Email domain '" + domain + "' looks like a typo. Please check the spelling.");
        }

        Boolean cachedValid = dnsCache.get(domain);
        if (cachedValid != null) {
            return cachedValid
                    ? new ValidationResult(true, clean, "Valid email address.")
                    : new ValidationResult(false, clean, "Email domain '" + domain + "' cannot receive emails.");
        }

        // Fast DNS MX / A record verification with caching
        try {
            Hashtable<String, String> env = new Hashtable<>();
            env.put("java.naming.factory.initial", "com.sun.jndi.dns.DnsContextFactory");
            env.put("com.sun.jndi.dns.timeout.initial", "800");
            env.put("com.sun.jndi.dns.timeout.retries", "1");

            DirContext ctx = new InitialDirContext(env);
            try {
                Attributes mxAttrs = ctx.getAttributes(domain, new String[]{"MX"});
                Attribute mx = mxAttrs.get("MX");
                if (mx != null && mx.size() > 0) {
                    boolean onlyNullMx = true;
                    for (int i = 0; i < mx.size(); i++) {
                        String val = String.valueOf(mx.get(i)).trim();
                        if (!"0 .".equals(val) && !"0.".equals(val)) {
                            onlyNullMx = false;
                            break;
                        }
                    }
                    if (onlyNullMx) {
                        dnsCache.put(domain, false);
                        return new ValidationResult(false, clean,
                                "Domain '" + domain + "' does not accept emails.");
                    }
                    dnsCache.put(domain, true);
                    return new ValidationResult(true, clean, "Valid email address.");
                }

                Attributes aAttrs = ctx.getAttributes(domain, new String[]{"A"});
                Attribute a = aAttrs.get("A");
                if (a != null && a.size() > 0) {
                    dnsCache.put(domain, true);
                    return new ValidationResult(true, clean, "Valid email address.");
                }
                dnsCache.put(domain, false);
                return new ValidationResult(false, clean,
                        "Email domain '" + domain + "' cannot receive emails.");
            } finally {
                ctx.close();
            }
        } catch (NameNotFoundException e) {
            dnsCache.put(domain, false);
            return new ValidationResult(false, clean,
                    "Email domain '" + domain + "' does not exist.");
        } catch (CommunicationException e) {
            logger.warn("DNS lookup timed out for domain {}: {}", domain, e.getMessage());
            return new ValidationResult(true, clean, "Email format looks valid.");
        } catch (NamingException e) {
            return new ValidationResult(false, clean,
                    "Could not verify email domain '" + domain + "'.");
        }
    }

    public void sendOtpEmail(String toEmail, String otp, String purposeLabel) {
        String subject = "Smart Recipe Planner - " + purposeLabel;
        String body = "Your verification code is: " + otp + "\n\nThis code is valid for 10 minutes. If you did not request this, you can safely ignore this email.";

        if (!isConfigured()) {
            logger.warn("SMTP credentials not configured (MAIL_USERNAME / MAIL_PASSWORD missing). Localhost Dev OTP [{}] for {}: {}", purposeLabel, toEmail, otp);
            System.out.println("=================================================================");
            System.out.println(">> LOCALHOST DEV OTP [" + purposeLabel + "] for [" + toEmail + "]: " + otp);
            System.out.println(">> To send real emails, set MAIL_USERNAME and MAIL_PASSWORD (Gmail App Password).");
            System.out.println("=================================================================");
            return;
        }

        mailExecutor.submit(() -> {
            try {
                SimpleMailMessage message = new SimpleMailMessage();
                message.setTo(toEmail);
                message.setFrom(mailUsername.trim());
                message.setSubject(subject);
                message.setText(body);
                mailSender.send(message);
                logger.info("Verification email [{}] dispatched to: {}", purposeLabel, toEmail);
            } catch (Exception e) {
                logger.error("Failed async SMTP send [{}] to {} (check Gmail App Password): {}", purposeLabel, toEmail, e.getMessage());
            }
        });
    }

    public void sendOtpEmail(String toEmail, String otp) {
        sendOtpEmail(toEmail, otp, "Email Verification OTP");
    }

    public void sendPasswordResetOtpEmail(String toEmail, String username, String otp) {
        sendOtpEmail(toEmail, otp, "Password Reset OTP");
    }
}
