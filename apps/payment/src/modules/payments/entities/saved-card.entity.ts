import {
    Column,
    CreateDateColumn,
    Entity,
    Index,
    PrimaryGeneratedColumn,
    UpdateDateColumn,
} from 'typeorm';

@Entity('saved_cards')
@Index(['travellerId', 'cardFingerprint'], { unique: true, where: '"card_fingerprint" IS NOT NULL' })
export class SavedCard {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Index()
    @Column({ name: 'traveller_id', type: 'uuid' })
    travellerId: string;

    @Column({ name: 'stripe_customer_id', type: 'varchar', length: 255 })
    stripeCustomerId: string;

    @Index({ unique: true })
    @Column({ name: 'stripe_payment_method_id', type: 'varchar', length: 255 })
    stripePaymentMethodId: string;

    @Column({ name: 'card_fingerprint', type: 'varchar', length: 255, nullable: true })
    cardFingerprint: string | null;

    @Column({ type: 'varchar', length: 32 })
    brand: string;

    @Column({ type: 'varchar', length: 4 })
    last4: string;

    @Column({ name: 'exp_month', type: 'int' })
    expMonth: number;

    @Column({ name: 'exp_year', type: 'int' })
    expYear: number;

    @Column({ name: 'holder_name', type: 'varchar', length: 120 })
    holderName: string;

    @Column({ name: 'is_default', type: 'boolean', default: false })
    isDefault: boolean;

    @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
    createdAt: Date;

    @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
    updatedAt: Date;
}