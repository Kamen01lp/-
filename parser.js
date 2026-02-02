const fs = require('fs/promises');
const axios = require('axios');
const cheerio = require('cheerio');
const readline = require('readline');

// Конфигурация
const CONFIG = {
    baseURL: 'https://www.bookvoed.ru/catalog/books-18030',
    outputFile: 'books.json',
    timeout: 10000,
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
    maxPages: 1500 // Большое значение для парсинга всех страниц
};

// Создаем интерфейс для чтения ввода
const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

// Функция для вопроса пользователю
function askQuestion(query) {
    return new Promise(resolve => {
        rl.question(query, answer => {
            resolve(answer);
        });
    });
}

// Класс для прогресс-бара
class ProgressBar {
    constructor(total) {
        this.total = total;
        this.current = 0;
        this.startTime = Date.now();
        this.booksCount = 0;
        this.width = 40;
    }

    update(page, booksOnPage, success = true) {
        this.current = page;
        this.booksCount += booksOnPage.length;
        
        const percent = this.total > 0 ? Math.min(100, Math.round((this.current / this.total) * 100)) : 0;
        const elapsed = (Date.now() - this.startTime) / 1000;
        const filled = this.total > 0 ? Math.round(this.width * percent / 100) : Math.round(this.width * (this.current % this.width));
        const empty = this.width - filled;
        
        let status = success ? '✅' : '❌';
        let percentText = this.total > 0 ? `${percent.toString().padStart(3)}%` : '∞ %';
        
        process.stdout.write(
            `\r${status} Страница ${this.current.toString().padStart(3)} | ` +
            `[${'█'.repeat(filled)}${'░'.repeat(empty)}] ${percentText} | ` +
            `📚 ${this.booksCount.toString().padStart(4)} книг | ` +
            `⏱️  ${elapsed.toFixed(1)}с`
        );
        
        if (this.total > 0 && this.current >= this.total) {
            process.stdout.write('\n');
        }
    }

    complete() {
        const elapsed = (Date.now() - this.startTime) / 1000;
        console.log('\n' + '='.repeat(60));
        console.log(`✨ Парсинг завершен за ${elapsed.toFixed(1)} секунд`);
        console.log(`📊 Результат: ${this.current} страниц, ${this.booksCount} книг`);
        console.log('='.repeat(60));
    }

    error(message) {
        console.log(`\n❌ Ошибка: ${message}`);
    }
}

// Основная функция
(async () => {
    console.log('🚀 Запуск парсера Bookvoed');
    console.log('='.repeat(60));
    
    // Запрашиваем у пользователя количество страниц
    console.log('\n📄 Сколько страниц нужно спарсить?');
    console.log('   Введите число или 0 для парсинга всех доступных страниц');
    
    const answer = await askQuestion('   Количество страниц: ');
    let pagesToParse = parseInt(answer);
    
    if (isNaN(pagesToParse) || pagesToParse < 0) {
        console.log('⚠️  Неверный ввод. Используется значение по умолчанию: все страницы');
        pagesToParse = 0;
    }
    
    if (pagesToParse === 0) {
        console.log('🔍 Будут парситься все доступные страницы...');
        // Для парсинга всех страниц установим большое значение
        pagesToParse = CONFIG.maxPages;
    } else {
        console.log(`🔧 Будут парситься ${pagesToParse} страниц...`);
    }
    
    // Закрываем интерфейс ввода
    rl.close();
    
    console.log('='.repeat(60));
    
    const allBooks = [];
    let currentPage = 1;
    let hasMoreData = true;
    let emptyPagesCount = 0;
    
    // Создаем прогресс-бар
    const progressBar = new ProgressBar(pagesToParse);
    
    try {
        while (hasMoreData && (pagesToParse === CONFIG.maxPages || currentPage <= pagesToParse)) {
            try {
                const url = `${CONFIG.baseURL}?page=${currentPage}`;
                const response = await axios.get(url, {
                    headers: { 'User-Agent': CONFIG.userAgent },
                    timeout: CONFIG.timeout
                });
                
                const $ = cheerio.load(response.data);
                const booksOnPage = [];
                
                // Ищем карточки книг
                const selectors = [
                    '.product-card', 
                    '.card', 
                    '.item', 
                    '.book-item',
                    '[class*="product"]',
                    '[class*="card"]',
                    'article',
                    '.catalog-grid > div',
                    '.catalog-grid > *'
                ];
                
                let cards = null;
                for (const selector of selectors) {
                    cards = $(selector);
                    if (cards.length > 0) break;
                }
                
                if (!cards || cards.length === 0) {
                    emptyPagesCount++;
                    
                    if (emptyPagesCount >= 2) {
                        progressBar.error(`2 пустые страницы подряд на странице ${currentPage}`);
                        hasMoreData = false;
                    }
                    
                    // Обновляем прогресс-бар (пустая страница)
                    progressBar.update(currentPage, [], false);
                    currentPage++;
                    continue;
                }
                
                // Сбрасываем счетчик пустых страниц
                emptyPagesCount = 0;
                
                // Парсим каждую карточку
                cards.each((index, element) => {
                    const parent = $(element);
                    
                    let name = '';
                    const nameSelectors = [
                        'a.product-description__link', 'h3', 'h4', '.title', '.name', '.product-name',
                        'a[class*="title"]', 'a[class*="name"]',
                        '[class*="title"]', '[class*="name"]',
                        'a:first-child'
                    ];
                    
                    for (const selector of nameSelectors) {
                        const found = parent.find(selector).first().text().trim();
                        if (found && found.length > 2) {
                            name = found;
                            break;
                        }
                    }
                    
                    let price = '';
                    const priceSelectors = [
                        '.price', '.cost', '.value', '.product-price',
                        '[class*="price"]', '[class*="cost"]',
                        'span[class*="rub"]', 'b', 'strong'
                    ];
                    
                    for (const selector of priceSelectors) {
                        const found = parent.find(selector).first().text().trim();
                        if (found && (found.includes('₽') || found.includes('руб') || /\d/.test(found))) {
                            price = found;
                            break;
                        }
                    }
                    
                    let author = '';
                    const authorSelectors = [
                        '.author', '.writer', '.product-author',
                        '[class*="author"]', 'span.small', 'div.small'
                    ];
                    
                    for (const selector of authorSelectors) {
                        const found = parent.find(selector).first().text().trim();
                        if (found && found.length > 2) {
                            author = found;
                            break;
                        }
                    }
                    
                    // Добавляем книгу если есть хоть что-то
                    if (name || price || author) {
                        booksOnPage.push({
                            name: name || 'Название не указано',
                            price: price || 'Цена не указана',
                            author: author || 'Автор не указан',
                            page: currentPage,
                            position: index + 1
                        });
                    }
                });
                
                if (booksOnPage.length > 0) {
                    allBooks.push(...booksOnPage);
                    
                    // Сохраняем промежуточный результат каждые 10 страниц
                    if (currentPage % 10 === 0) {
                        await fs.writeFile(
                            'partial_result.json',
                            JSON.stringify(allBooks, null, 2),
                            'utf-8'
                        );
                    }
                    
                    // Обновляем прогресс-бар
                    progressBar.update(currentPage, booksOnPage);
                    currentPage++;
                } else {
                    // Если на странице 0 книг
                    progressBar.error(`На странице ${currentPage} нет книг`);
                    hasMoreData = false;
                }
                
                // Пауза между запросами
                await new Promise(resolve => setTimeout(resolve, 800));
                
            } catch (error) {
                if (error.response && error.response.status === 404) {
                    progressBar.error(`Страница ${currentPage} не найдена (404)`);
                    hasMoreData = false;
                } else if (pagesToParse === CONFIG.maxPages) {
                    // При парсинге всех страниц просто переходим к следующей
                    progressBar.update(currentPage, [], false);
                    currentPage++;
                } else {
                    // Обновляем прогресс-бар с ошибкой
                    progressBar.update(currentPage, [], false);
                    currentPage++;
                }
                
                // Пауза при ошибке
                await new Promise(resolve => setTimeout(resolve, 2000));
            }
        }
        
        // Завершаем прогресс-бар
        progressBar.complete();
        
        // Сохраняем финальный результат
        if (allBooks.length > 0) {
            const jsonData = JSON.stringify({
                metadata: {
                    source: CONFIG.baseURL,
                    parsedAt: new Date().toISOString(),
                    totalPages: currentPage - 1,
                    totalBooks: allBooks.length,
                    userRequestedPages: answer
                },
                books: allBooks
            }, null, 2);
            
            await fs.writeFile(CONFIG.outputFile, jsonData, 'utf-8');
            console.log(`💾 JSON сохранен в: ${CONFIG.outputFile}`);
            
            // Сохраняем в CSV
            const csvContent = [
                'Название;Цена;Автор;Страница;Позиция',
                ...allBooks.map(book => 
                    `"${book.name.replace(/"/g, '""')}";"${book.price}";"${book.author}";${book.page};${book.position}`
                )
            ].join('\n');
            
            await fs.writeFile('books.csv', '\ufeff' + csvContent, 'utf-8');
            console.log(`📄 CSV сохранен в: books.csv`);
            
            // Показываем статистику
            console.log('\n📊 Статистика:');
            console.log(`   📖 Всего книг: ${allBooks.length}`);
            console.log(`   📄 Страниц обработано: ${currentPage - 1}`);
            if (currentPage - 1 > 0) {
                console.log(`   📈 Среднее на страницу: ${(allBooks.length / (currentPage - 1)).toFixed(1)}`);
            }
            
        } else {
            console.log('😞 Не найдено ни одной книги');
        }
        
    } catch (error) {
        console.error('\n❌ Критическая ошибка:', error.message);
    }
})();