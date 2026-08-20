import mongoose, { Connection, Document, Model, Schema } from 'mongoose';

export interface ILoginCode extends Document {
    email: string;
    codeHash: string;
    expiresAt: Date;
    attempts: number;
    usedAt?: Date;
    createdAt: Date;
}

export interface ILoginAttempt extends Document {
    ip: string;
    email: string;
    resultado: string;
    em: Date;
}

const LoginCodeSchema = new Schema<ILoginCode>({
    email: { type: String, required: true, trim: true, lowercase: true, index: true },
    // Guardamos só o hash. O código em si existe apenas no e-mail da pessoa.
    codeHash: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    attempts: { type: Number, default: 0 },
    usedAt: { type: Date },
    createdAt: { type: Date, default: Date.now },
});
// O próprio Mongo apaga os vencidos, sem faxina manual.
LoginCodeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const LoginAttemptSchema = new Schema<ILoginAttempt>({
    ip: { type: String, required: true, index: true },
    email: { type: String, trim: true, lowercase: true },
    resultado: { type: String, required: true },
    em: { type: Date, default: Date.now },
});
LoginAttemptSchema.index({ em: 1 }, { expireAfterSeconds: 60 * 60 * 24 });

/**
 * Registra os modelos na conexão do app.
 *
 * Aceita uma conexão explícita porque um projeto pode ter mais de uma. Sem
 * ela, usa a conexão padrão do mongoose, que é o caso dos dois apps da paróquia.
 */
export const criarModelos = (conexao?: Connection) => {
    const alvo = conexao ?? mongoose.connection;

    // Reaproveita o modelo se ele já foi registrado, senão o serverless
    // estoura "OverwriteModelError" quando a função é reaproveitada.
    const registrar = <T>(nome: string, schema: Schema<any>): Model<T> =>
        (alvo.models[nome] as Model<T>) ?? (alvo.model(nome, schema) as unknown as Model<T>);

    return {
        LoginCode: registrar<ILoginCode>('LoginCode', LoginCodeSchema),
        LoginAttempt: registrar<ILoginAttempt>('LoginAttempt', LoginAttemptSchema),
    };
};
