import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { NextFunction, Request, Response, Router } from 'express';
import { Connection } from 'mongoose';
import { criarModelos } from './modelos';
import { criarMailer } from './mailer';
import {
    AuthConfig,
    AuthUser,
    InvalidCodeError,
    OPCOES_PADRAO,
    Opcoes,
    RateLimitError,
    ResultadoPedido,
} from './tipos';

export * from './tipos';
export { mailProvider, mailFrom, mailReplyTo, criarMailer } from './mailer';

declare global {
    // eslint-disable-next-line @typescript-eslint/no-namespace
    namespace Express {
        interface Request {
            authUser?: AuthUser;
        }
    }
}

const normalizeEmail = (email: unknown) => String(email ?? '').trim().toLowerCase();
const minutosAtras = (m: number) => new Date(Date.now() - m * 60_000);

export const criarAuth = (config: AuthConfig, conexao?: Connection) => {
    if (!config.jwtSecret || config.jwtSecret.length < 32) {
        throw new Error('jwtSecret ausente ou curto demais. Gere um com: openssl rand -hex 32');
    }

    const op: Opcoes = { ...OPCOES_PADRAO, ...(config.opcoes ?? {}) };
    const { LoginCode, LoginAttempt } = criarModelos(conexao);
    const enviarEmail = config.enviarEmail ?? criarMailer(config.nomeDoGrupo);

    const temAcesso = config.temAcesso ?? ((u: AuthUser) => u.status === 'aprovado' || u.status === 'admin');
    const bloqueado = config.bloqueado ?? ((u: AuthUser) => u.status === 'inativo' || u.status === 'recusado');
    const ehAdmin = config.ehAdmin ?? ((u: AuthUser) => u.status === 'admin');

    /** HMAC em vez do código puro: quem ler o banco não entra com ele. */
    const hashCode = (code: string) =>
        crypto.createHmac('sha256', config.jwtSecret).update(code).digest('hex');

    const gerarCodigo = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');

    const registrar = (ip: string, email: string, resultado: string) =>
        LoginAttempt.create({ ip, email, resultado }).catch(() => undefined);

    const assinar = (user: AuthUser) =>
        jwt.sign({ sub: user.id, email: user.email }, config.jwtSecret, {
            expiresIn: `${op.sessaoDias}d`,
        });

    /**
     * Gera e envia o código, devolvendo o que aconteceu.
     *
     * O resultado é específico de propósito: quem não tem cadastro precisa
     * saber disso em vez de esperar um e-mail que nunca vem. O freio por
     * origem é o que impede que essa clareza vire um scanner de membros.
     */
    const pedirCodigo = async (rawEmail: string, ip: string): Promise<ResultadoPedido> => {
        const email = normalizeEmail(rawEmail);

        const doIp = await LoginAttempt.countDocuments({
            ip,
            em: { $gte: minutosAtras(op.janelaMinutos) },
        });
        if (doIp >= op.maxPorIp) {
            await registrar(ip, email, 'bloqueado');
            throw new RateLimitError('Muitas tentativas deste aparelho. Espere alguns minutos.');
        }

        const user = await config.buscarPorEmail(email);

        if (!user) {
            await registrar(ip, email, 'nao_encontrado');
            return 'nao_encontrado';
        }
        if (bloqueado(user)) {
            await registrar(ip, email, 'sem_acesso');
            return 'sem_acesso';
        }

        const recentes = await LoginCode.countDocuments({
            email,
            createdAt: { $gte: minutosAtras(op.janelaMinutos) },
        });
        if (recentes >= op.maxPorEmail) {
            throw new RateLimitError('Muitos pedidos de código. Espere alguns minutos.');
        }

        const codigo = gerarCodigo();
        await LoginCode.create({
            email,
            codeHash: hashCode(codigo),
            expiresAt: new Date(Date.now() + op.codigoMinutos * 60_000),
        });

        const primeiroNome = user.name.split(' ')[0];
        await enviarEmail(
            email,
            `Seu código de acesso ao portal ${config.nomeDoGrupo}`,
            `Olá, ${primeiroNome}!\n\nSeu código de acesso é ${codigo}\n\n` +
                `Ele vale por ${op.codigoMinutos} minutos. Se não foi você que pediu, é só ignorar este e-mail.`,
            `<p>Olá, ${primeiroNome}!</p>
             <p>Seu código de acesso é:</p>
             <p style="font-size:32px;font-weight:bold;letter-spacing:6px;margin:16px 0">${codigo}</p>
             <p>Ele vale por ${op.codigoMinutos} minutos. Se não foi você que pediu, é só ignorar este e-mail.</p>`
        );

        await registrar(ip, email, 'enviado');
        return 'enviado';
    };

    const conferirCodigo = async (rawEmail: string, rawCode: string) => {
        const email = normalizeEmail(rawEmail);
        const codigo = String(rawCode ?? '').trim();

        if (!/^\d{6}$/.test(codigo)) throw new InvalidCodeError('Código inválido ou expirado.');

        const registro = await LoginCode.findOne({
            email,
            usedAt: { $exists: false },
            expiresAt: { $gt: new Date() },
        }).sort({ createdAt: -1 });

        if (!registro) throw new InvalidCodeError('Código inválido ou expirado.');
        if (registro.attempts >= op.maxTentativas) {
            throw new InvalidCodeError('Código bloqueado por excesso de tentativas. Peça um novo.');
        }

        registro.attempts += 1;
        await registro.save();

        const esperado = Buffer.from(registro.codeHash);
        const recebido = Buffer.from(hashCode(codigo));
        const confere = esperado.length === recebido.length && crypto.timingSafeEqual(esperado, recebido);
        if (!confere) throw new InvalidCodeError('Código inválido ou expirado.');

        registro.usedAt = new Date();
        await registro.save();

        const user = await config.buscarPorEmail(email);
        if (!user) throw new InvalidCodeError('Código inválido ou expirado.');

        await config.aoEntrar?.(user);
        return { token: assinar(user), user };
    };

    /**
     * Confere a sessão e recarrega a pessoa do banco a cada requisição.
     * Ler do banco em vez de confiar no token faz com que tirar o acesso
     * de alguém tenha efeito na hora, sem esperar o token vencer.
     */
    const requireAuth = async (req: Request, res: Response, next: NextFunction) => {
        const header = req.headers.authorization || '';
        const token = header.startsWith('Bearer ') ? header.slice(7) : '';
        if (!token) return res.status(401).json({ error: 'Não autenticado' });

        try {
            const payload = jwt.verify(token, config.jwtSecret) as { sub: string };
            const user = await config.buscarPorId(payload.sub);
            if (!user || bloqueado(user)) return res.status(403).json({ error: 'Acesso negado' });

            req.authUser = user;
            next();
        } catch {
            return res.status(401).json({ error: 'Sessão inválida ou expirada' });
        }
    };

    const requireApproved = (req: Request, res: Response, next: NextFunction) => {
        if (!req.authUser || !temAcesso(req.authUser)) {
            return res
                .status(403)
                .json({ error: 'Cadastro aguardando aprovação', status: req.authUser?.status });
        }
        next();
    };

    const requireAdmin = (req: Request, res: Response, next: NextFunction) => {
        if (!req.authUser || !ehAdmin(req.authUser)) {
            return res.status(403).json({ error: 'Apenas administradores' });
        }
        next();
    };

    /** Rotas prontas: monte com app.use('/api', auth.router). */
    const router = Router();

    router.post('/auth/request-code', async (req, res) => {
        const { email } = req.body ?? {};
        if (!email || typeof email !== 'string') {
            return res.status(400).json({ error: 'Informe o e-mail' });
        }

        try {
            const resultado = await pedirCodigo(email, req.ip || 'desconhecido');

            if (resultado === 'nao_encontrado') {
                return res
                    .status(404)
                    .json({ resultado, error: `Não encontramos esse e-mail no cadastro.` });
            }
            if (resultado === 'sem_acesso') {
                return res
                    .status(403)
                    .json({ resultado, error: 'Esse cadastro não está ativo. Fale com a coordenação.' });
            }
            return res.status(200).json({ resultado, message: 'Código enviado. Ele chega em instantes.' });
        } catch (err) {
            if (err instanceof RateLimitError) return res.status(429).json({ error: err.message });
            console.error('Erro ao enviar código de acesso:', err);
            return res.status(500).json({ error: 'Não foi possível enviar o código agora' });
        }
    });

    router.post('/auth/verify-code', async (req, res) => {
        const { email, code } = req.body ?? {};
        if (!email || !code) return res.status(400).json({ error: 'Informe o e-mail e o código' });

        try {
            const { token, user } = await conferirCodigo(email, code);
            return res.status(200).json({ token, user });
        } catch (err) {
            if (err instanceof InvalidCodeError) return res.status(401).json({ error: err.message });
            console.error('Erro ao validar código de acesso:', err);
            return res.status(500).json({ error: 'Não foi possível validar o código agora' });
        }
    });

    router.get('/auth/me', requireAuth, (req, res) => res.status(200).json({ user: req.authUser }));

    return {
        pedirCodigo,
        conferirCodigo,
        assinar,
        requireAuth,
        requireApproved,
        requireAdmin,
        router,
        temAcesso,
        ehAdmin,
        bloqueado,
    };
};
