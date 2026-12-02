import { Module } from '@nestjs/common';
import { ClientsModule, Transport } from '@nestjs/microservices';
import { ConfigService } from '@nestjs/config';
import { join } from 'path';

export const IDENTITY_CLIENT = 'IDENTITY_GRPC_CLIENT';
export const CATALOG_CLIENT = 'CATALOG_GRPC_CLIENT';
export const INVENTORY_CLIENT = 'INVENTORY_GRPC_CLIENT';
export const PAYMENT_CLIENT = 'PAYMENT_GRPC_CLIENT';

@Module({
    imports: [
        ClientsModule.registerAsync([
            {
                name: IDENTITY_CLIENT,
                inject: [ConfigService],
                useFactory: (config: ConfigService) => ({
                    transport: Transport.GRPC,
                    options: {
                        package: 'identity',
                        protoPath: join(process.cwd(), 'libs/contracts/src/proto/identity.proto'),
                        url: config.get<string>('booking.grpc.identityUrl'),
                        loader: {
                            keepCase: true
                        }
                    },
                }),
            },
            {
                name: CATALOG_CLIENT,
                inject: [ConfigService],
                useFactory: (config: ConfigService) => ({
                    transport: Transport.GRPC,
                    options: {
                        package: 'catalog',
                        protoPath: join(process.cwd(), 'libs/contracts/src/proto/catalog.proto'),
                        url: config.get<string>('booking.grpc.catalogUrl'),
                        loader: { keepCase: true },
                    },
                }),
            },
            {
                name: INVENTORY_CLIENT,
                inject: [ConfigService],
                useFactory: (config: ConfigService) => ({
                    transport: Transport.GRPC,
                    options: {
                        package: 'inventory',
                        protoPath: join(process.cwd(), 'libs/contracts/src/proto/inventory.proto'),
                        url: config.get<string>('booking.grpc.inventoryUrl'),
                        loader: { keepCase: true },
                    },
                }),
            },
            {
                name: PAYMENT_CLIENT,
                inject: [ConfigService],
                useFactory: (config: ConfigService) => ({
                    transport: Transport.GRPC,
                    options: {
                        package: 'payment',
                        protoPath: join(process.cwd(), 'libs/contracts/src/proto/payment.proto'),
                        url: config.get<string>('booking.grpc.paymentUrl'),
                        loader: { keepCase: true },
                    },
                }),
            },
        ]),
    ],
    exports: [ClientsModule],
})
export class BookingClientsModule { }