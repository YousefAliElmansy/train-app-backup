import { Module } from '@nestjs/common';
import { CatalogController } from './catalog.controller';
import { CatalogClientModule } from '../../clients/catalog-client.module';

@Module({
    imports: [CatalogClientModule],
    controllers: [CatalogController],
})
export class CatalogModule { }