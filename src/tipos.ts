/**
 * O pacote não conhece o modelo de usuário de nenhum app.
 * Cada projeto entrega as funções de busca e a tradução para este formato,
 * e é isso que permite bancos de usuários completamente separados.
 */
export interface AuthUser {
    id: string;
    name: string;
    email: string;
    /** Livre. Os apps da paróquia usam pendente, aprovado, admin, inativo e recusado. */
    status?: string;
    /** O app pode carregar o que quiser aqui, o pacote não mexe. */
    [extra: string]: unknown;
}

export interface EnviarEmail {
    (para: string, assunto: string, texto: string, html?: string): Promise<void>;
}

export interface AuthConfig {
    /** Assina a sessão e deriva o hash dos códigos. Mínimo de 32 caracteres. */
    jwtSecret: string;

    /** Aparece no remetente e no corpo do e-mail. Ex: "Acólitos NSC". */
    nomeDoGrupo: string;

    buscarPorEmail: (email: string) => Promise<AuthUser | null>;
    buscarPorId: (id: string) => Promise<AuthUser | null>;

    /** Chamado depois de um login bem-sucedido, para o app anotar o que quiser. */
    aoEntrar?: (user: AuthUser) => Promise<void>;

    /**
     * Quem enxerga as áreas internas.
     * Padrão: status "aprovado" ou "admin".
     */
    temAcesso?: (user: AuthUser) => boolean;

    /**
     * Quem não consegue nem abrir sessão nem pedir código.
     * Padrão: status "inativo" ou "recusado".
     */
    bloqueado?: (user: AuthUser) => boolean;

    /** Padrão: status "admin". */
    ehAdmin?: (user: AuthUser) => boolean;

    /** Como o e-mail sai. Se omitido, usa o mailer embutido (Resend ou SMTP). */
    enviarEmail?: EnviarEmail;

    /** Ajustes finos. Todos têm padrão sensato. */
    opcoes?: Partial<Opcoes>;
}

export interface Opcoes {
    /** Dias até a sessão expirar. */
    sessaoDias: number;
    /** Minutos de validade do código. */
    codigoMinutos: number;
    /** Tentativas erradas antes do código morrer. */
    maxTentativas: number;
    /** Janela do freio, em minutos. */
    janelaMinutos: number;
    /** Códigos por e-mail dentro da janela. */
    maxPorEmail: number;
    /** Tentativas por origem dentro da janela. Segura varredura de e-mails. */
    maxPorIp: number;
}

export const OPCOES_PADRAO: Opcoes = {
    sessaoDias: 30,
    codigoMinutos: 10,
    maxTentativas: 5,
    janelaMinutos: 15,
    maxPorEmail: 3,
    maxPorIp: 12,
};

export type ResultadoPedido = 'enviado' | 'nao_encontrado' | 'sem_acesso';

export class RateLimitError extends Error {}
export class InvalidCodeError extends Error {}
