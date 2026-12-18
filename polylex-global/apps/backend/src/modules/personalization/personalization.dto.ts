import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';

export class PronunciationStatDto {
  @IsString()
  @Matches(/^[a-z-]{1,20}$/)
  contrast: string;

  @IsInt()
  @Min(0)
  @Max(100)
  score: number;

  @IsInt()
  @Min(0)
  @Max(100000)
  answers: number;
}

export class RefreshInsightDto {
  @ApiPropertyOptional({ example: 'en' })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  languageCode?: string;

  @ApiPropertyOptional({ type: [PronunciationStatDto], description: 'Pronunciation gym results kept on the device' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => PronunciationStatDto)
  pronunciation?: PronunciationStatDto[];
}
