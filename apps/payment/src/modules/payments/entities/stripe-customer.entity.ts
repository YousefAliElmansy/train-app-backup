import {
    Column,
    CreateDateColumn,
    Entity,
    Index,
    PrimaryGeneratedColumn,
    UpdateDateColumn,
} from 'typeorm';

@Entity('stripe_customers')
export class StripeCustomer {
    @PrimaryGeneratedColumn('uuid')
    id: string;

    @Index({ unique: true })
    @Column({ name: 'traveller_id', type: 'uuid' })
    travellerId: string;

    @Index({ unique: true })
    @Column({ name: 'stripe_customer_id', type: 'varchar', length: 255 })
    stripeCustomerId: string;

    @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
    createdAt: Date;

    @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
    updatedAt: Date;
}