import { HttpModule, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { AppController } from './app.controller';
import { BotService } from './services/bot.service';
import { BotRequestMiddleware } from './middleware/botRequest';
import { CommandService } from './services/command.service';

import { ConfigService } from './services/config.service';
import { MessagesService } from './services/messages.service';
import { ModeratorsService } from './services/moderators.service';
import { TagsService } from './services/tags.service';
import { ExpulsionGifService } from './services/expulsion-gif.service';
import { RandomMentionService } from './services/random-mention.service';
import { HangmanService } from './services/hangman.service';
import { TarotService } from './modules/ai/tarot.service';

import { DatabaseService } from './database/database.service';
import { PointsRepository } from './database/points.repository';
import { QuestionOfDayRepository } from './database/question-of-day.repository';
import { FactRepository } from './database/fact.repository';
import { MusicHistoryRepository } from './database/music-history.repository';
import { HangmanRepository } from './database/hangman.repository';
import { TarotRepository } from './database/tarot.repository';
import { CooldownRepository } from './database/cooldown.repository';
import { PointsService } from './services/points.service';
import { CooldownService } from './services/cooldown.service';

import { WelcomeService } from './modules/welcome/welcome.service';
import { AutofrasesService } from './modules/autofrases/autofrases.service';

import { YoutubeService } from './modules/youtube/youtube.service';
import { AiService } from './modules/ai/ai.service';
import { GroqService } from './modules/ai/groq.service';
import { AiRaceService } from './modules/ai/ai-race.service';
import { CompatibilityService } from './modules/ai/compatibility.service';
import { AstralCompatibilityService } from './modules/ai/astral-compatibility.service';
import { PracticeService } from './modules/ai/practice.service';
import { HoroscopeService } from './modules/ai/horoscope.service';
import { MusicService } from './modules/ai/music.service';
import { QuestionOfDayService } from './modules/ai/question-of-day.service';
import { FactService } from './modules/ai/fact.service';
import { PlayerQueueService } from './modules/player/player-queue.service';
import { PlayerController } from './player.controller';

import { AyudaHandler } from './commands/ayuda';
import { AyudaModsHandler } from './commands/ayudamods';
import { PingHandler } from './commands/ping';
import { VersionHandler } from './commands/version';
import { StaffHandler } from './commands/staff';
import { CreadorHandler } from './commands/creador';
import { FilosofiaHandler } from './commands/filosofia';
import { ReglasHandler } from './commands/reglas';
import { PuntosHandler } from './commands/puntos';
import { SumarPuntosHandler } from './commands/sumarpuntos';
import { BanHandler } from './commands/ban';
import { AhorcadoHandler } from './commands/ahorcado';
import { NombreHandler } from './commands/nombre';
import { TarotHandler } from './commands/tarot';
import { PerfilHandler } from './commands/perfil';
import { BienvenidaHandler } from './commands/bienvenida';
import { CompatibilidadHandler } from './commands/compatibilidad';
import { CompatibilidadTestHandler } from './commands/compatibilidadtest';
import { CompatibilidadAstralHandler } from './commands/compatibilidadastral';
import { ReproducirHandler } from './commands/reproducir';
import { PracticaHandler } from './commands/practica';
import { HoroscopoHandler } from './commands/horoscopo';
import { MusicaHandler } from './commands/musica';
import { DiaHandler } from './commands/dia';
import { DatoHandler } from './commands/dato';
import { BanRankingHandler } from './commands/banranking';
import { BanStatsRepository } from './database/ban-stats.repository';
import { MediaService } from './services/media.service';

@Module({
    imports: [
        HttpModule
    ],
    controllers: [
        AppController,
        PlayerController,
    ],
    providers: [
        BotService,
        CommandService,

        // config
        ConfigService,
        MessagesService,
        ModeratorsService,
        TagsService,
        ExpulsionGifService,
        RandomMentionService,
        HangmanService,
        TarotService,

        // base de datos
        DatabaseService,
        PointsRepository,
        QuestionOfDayRepository,
        FactRepository,
        MusicHistoryRepository,
        HangmanRepository,
        TarotRepository,
        CooldownRepository,
        BanStatsRepository,
        MediaService,
        PointsService,
        CooldownService,

        // módulos
        WelcomeService,
        AutofrasesService,
        YoutubeService,
        AiService,
        GroqService,
        AiRaceService,
        CompatibilityService,
        AstralCompatibilityService,
        PracticeService,
        HoroscopeService,
        MusicService,
        QuestionOfDayService,
        FactService,
        PlayerQueueService,

        // comandos
        AyudaHandler,
        AyudaModsHandler,
        PingHandler,
        VersionHandler,
        StaffHandler,
        CreadorHandler,
        FilosofiaHandler,
        ReglasHandler,
        PuntosHandler,
        SumarPuntosHandler,
        BanHandler,
        AhorcadoHandler,
        NombreHandler,
        TarotHandler,
        PerfilHandler,
        BienvenidaHandler,
        CompatibilidadHandler,
        CompatibilidadTestHandler,
        CompatibilidadAstralHandler,
        ReproducirHandler,
        PracticaHandler,
        HoroscopoHandler,
        MusicaHandler,
        DiaHandler,
        DatoHandler,
        BanRankingHandler,
    ],
})
export class AppModule implements NestModule {
    configure(consumer: MiddlewareConsumer) {
        // configura el middleware de verificación de header para el controlador principal
        consumer.apply(BotRequestMiddleware).forRoutes(AppController)
    }
}
