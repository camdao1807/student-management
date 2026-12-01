import { Global, Module } from '@nestjs/common';
import { CurrentScopeService } from './current-scope.service';
import { ScopeService } from './scope.service';

@Global()
@Module({
  providers: [ScopeService, CurrentScopeService],
  exports: [ScopeService, CurrentScopeService],
})
export class ScopeModule {}
