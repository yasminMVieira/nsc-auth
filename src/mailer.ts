import nodemailer from 'nodemailer';
import { EnviarEmail } from './tipos';

/**
 * Dois caminhos possíveis:
 *
 *  - resend: uma chamada HTTPS comum, que funciona em qualquer hospedagem,
 *            inclusive onde a saída SMTP é bloqueada (Vercel no plano Hobby).
 *  - smtp:   o Gmail via nodemailer, útil para testar na máquina sem chave.
 *
 * Se a RESEND_API_KEY existir ela ganha.
 */
export type MailProvider = 'resend' | 'smtp' | 'nenhum';

export const mailProvider = (): MailProvider => {
    if (process.env.RESEND_API_KEY) return 'resend';
    if (process.env.GMAIL_USER && process.env.GMAIL_PASS) return 'smtp';
    return 'nenhum';
};

export const mailFrom = (nomeDoGrupo: string) =>
    process.env.MAIL_FROM || `${nomeDoGrupo} <onboarding@resend.dev>`;

/** Para onde vão as respostas, já que o remetente pode não ter caixa postal. */
export const mailReplyTo = () => process.env.MAIL_REPLY_TO || process.env.GMAIL_USER || '';

export const criarMailer = (nomeDoGrupo: string): EnviarEmail => {
    return async (para, assunto, texto, html) => {
        const from = mailFrom(nomeDoGrupo);
        const replyTo = mailReplyTo();
        const provider = mailProvider();

        if (provider === 'resend') {
            const resposta = await fetch('https://api.resend.com/emails', {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    from,
                    to: [para],
                    subject: assunto,
                    text: texto,
                    html,
                    ...(replyTo ? { reply_to: [replyTo] } : {}),
                }),
            });

            if (!resposta.ok) {
                // O corpo do erro do Resend diz o que faltou, normalmente
                // domínio não verificado ou chave errada.
                throw new Error(`Resend recusou o envio (HTTP ${resposta.status}): ${await resposta.text()}`);
            }
            return;
        }

        if (provider === 'smtp') {
            const transporter = nodemailer.createTransport({
                service: 'gmail',
                auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_PASS },
            });
            await transporter.sendMail({
                from,
                to: para,
                subject: assunto,
                text: texto,
                html,
                ...(replyTo ? { replyTo } : {}),
            });
            return;
        }

        throw new Error(
            'Nenhum envio de e-mail configurado. Defina RESEND_API_KEY, ou GMAIL_USER e GMAIL_PASS.'
        );
    };
};
