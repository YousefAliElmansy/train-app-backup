import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { StationsSeedService } from '../modules/stations/seed/stations.seed';

async function runSeed() {
    const app = await NestFactory.createApplicationContext(AppModule);
    try {
        const stationsSeed = app.get(StationsSeedService);
        await stationsSeed.seed();
        console.log('Catalog seed completed successfully.');
    } finally {
        await app.close();
    }
}
runSeed();