import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// 제품 세 가지입니다. label은 고르는 칸에 보이는 글입니다.
const products = [
  { product_id: 'P-SILVER', name: '텀블러 실버', color: '은색', label: '은색 텀블러' },
  { product_id: 'P-WHITE', name: '텀블러 화이트', color: '흰색', label: '흰색 텀블러' },
  { product_id: 'P-BLACK', name: '텀블러 블랙', color: '검정', label: '검정 텀블러' },
];

@Controller('api')
export class CatalogController {
  @Get('products')
  getProducts(): typeof products {
    return products;
  }

  // 검사기준은 앱 폴더의 standards 폴더에서 읽습니다.
  @Get('standards/:revision')
  getStandard(@Param('revision') revision: string): unknown {
    if (revision !== 'Rev.A' && revision !== 'Rev.B') {
      throw new NotFoundException('검사기준을 찾을 수 없습니다.');
    }

    const filePath = path.join(process.cwd(), 'standards', `${revision}.json`);
    return JSON.parse(readFileSync(filePath, 'utf8')) as unknown;
  }

  // 3번 탭에서 읽을 검사기준 원문 글(NotebookLM에 올린 원문과 같은 파일)
  @Get('standards/:revision/text')
  getStandardText(@Param('revision') revision: string): { revision: string; text: string } {
    if (revision !== 'Rev.A' && revision !== 'Rev.B') {
      throw new NotFoundException('검사기준을 찾을 수 없습니다.');
    }

    const filePath = path.join(process.cwd(), 'standards', `notebooklm-${revision}.md`);
    return { revision, text: readFileSync(filePath, 'utf8') };
  }
}
