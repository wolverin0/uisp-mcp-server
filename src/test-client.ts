import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { spawn } from 'child_process';
import readline from 'readline';
import chalk from 'chalk';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

interface TestResult {
  tool: string;
  success: boolean;
  duration: number;
  result?: any;
  error?: any;
}

class MCPTestClient {
  private client: Client;
  private transport: StdioClientTransport;
  private serverProcess: any;
  private rl: readline.Interface;
  private testResults: TestResult[] = [];

  constructor() {
    this.client = new Client({
      name: 'mcp-uisp-test-client',
      version: '1.0.0',
    }, {
      capabilities: {},
    });

    this.rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
  }

  async start() {
    try {
      console.log(chalk.blue('🚀 Starting MCP UISP Test Client...'));

      // Start the server process
      const serverPath = join(__dirname, 'server.js');
      this.serverProcess = spawn('node', [serverPath], {
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      this.transport = new StdioClientTransport({
        command: 'node',
        args: [serverPath],
      });

      await this.client.connect(this.transport);
      console.log(chalk.green('✓ Connected to MCP UISP Server'));

      // List available tools
      await this.listTools();

      // Run interactive test loop
      await this.runInteractiveTests();
    } catch (error: any) {
      console.error(chalk.red('Failed to start test client:'), error);
      process.exit(1);
    }
  }

  private async listTools() {
    const response = await this.client.listTools();
    console.log(chalk.yellow(`\n📋 Available Tools (${response.tools.length}):\n`));
    
    // Group tools by category
    const categories: Record<string, any[]> = {};
    
    response.tools.forEach(tool => {
      const category = tool.name.split('_')[1]; // e.g., "crm" or "nms"
      if (!categories[category]) {
        categories[category] = [];
      }
      categories[category].push(tool);
    });

    // Display by category
    Object.entries(categories).forEach(([category, tools]) => {
      console.log(chalk.cyan(`  ${category.toUpperCase()} Tools:`));
      tools.forEach(tool => {
        console.log(`    • ${chalk.white(tool.name)} - ${chalk.gray(tool.description)}`);
      });
      console.log();
    });
  }

  private async runInteractiveTests() {
    console.log(chalk.yellow('\n🧪 Interactive Test Mode\n'));
    console.log('Commands:');
    console.log('  test <tool_name> - Test a specific tool');
    console.log('  test-all - Run all tool tests');
    console.log('  test-category <category> - Test all tools in a category');
    console.log('  results - Show test results');
    console.log('  exit - Exit the test client\n');

    this.promptUser();
  }

  private promptUser() {
    this.rl.question(chalk.cyan('test> '), async (input) => {
      const [command, ...args] = input.trim().split(' ');

      switch (command) {
        case 'test':
          if (args[0]) {
            await this.testTool(args[0]);
          } else {
            console.log(chalk.red('Please specify a tool name'));
          }
          break;

        case 'test-all':
          await this.testAllTools();
          break;

        case 'test-category':
          if (args[0]) {
            await this.testCategory(args[0]);
          } else {
            console.log(chalk.red('Please specify a category (crm/nms)'));
          }
          break;

        case 'results':
          this.showResults();
          break;

        case 'exit':
          await this.cleanup();
          return;

        default:
          console.log(chalk.red('Unknown command'));
      }

      this.promptUser();
    });
  }

  private async testTool(toolName: string) {
    console.log(chalk.blue(`\nTesting tool: ${toolName}`));
    
    const startTime = Date.now();
    const testParams = this.getTestParams(toolName);

    try {
      const result = await this.client.callTool({
        name: toolName,
        arguments: testParams,
      });

      const duration = Date.now() - startTime;
      const parsed = JSON.parse(result.content[0].text);

      this.testResults.push({
        tool: toolName,
        success: parsed.success !== false,
        duration,
        result: parsed,
      });

      if (parsed.success !== false) {
        console.log(chalk.green(`✓ Success (${duration}ms)`));
        console.log(chalk.gray(JSON.stringify(parsed, null, 2)));
      } else {
        console.log(chalk.red(`✗ Failed (${duration}ms)`));
        console.log(chalk.red(JSON.stringify(parsed.error, null, 2)));
      }
    } catch (error: any) {
      const duration = Date.now() - startTime;
      
      this.testResults.push({
        tool: toolName,
        success: false,
        duration,
        error: error.message,
      });

      console.log(chalk.red(`✗ Error (${duration}ms): ${error.message}`));
    }
  }

  private async testAllTools() {
    const response = await this.client.listTools();
    console.log(chalk.blue(`\nTesting all ${response.tools.length} tools...\n`));

    for (const tool of response.tools) {
      await this.testTool(tool.name);
      await new Promise(resolve => setTimeout(resolve, 500)); // Delay between tests
    }

    this.showResults();
  }

  private async testCategory(category: string) {
    const response = await this.client.listTools();
    const categoryTools = response.tools.filter(t => t.name.includes(`_${category}_`));
    
    console.log(chalk.blue(`\nTesting ${categoryTools.length} ${category.toUpperCase()} tools...\n`));

    for (const tool of categoryTools) {
      await this.testTool(tool.name);
      await new Promise(resolve => setTimeout(resolve, 500));
    }

    this.showResults();
  }

  private showResults() {
    console.log(chalk.yellow('\n📊 Test Results Summary\n'));

    const total = this.testResults.length;
    const passed = this.testResults.filter(r => r.success).length;
    const failed = total - passed;
    const avgDuration = this.testResults.reduce((sum, r) => sum + r.duration, 0) / total;

    console.log(`Total Tests: ${total}`);
    console.log(`${chalk.green(`Passed: ${passed}`)} | ${chalk.red(`Failed: ${failed}`)}`);
    console.log(`Average Duration: ${avgDuration.toFixed(0)}ms\n`);

    // Show failed tests
    if (failed > 0) {
      console.log(chalk.red('Failed Tests:'));
      this.testResults
        .filter(r => !r.success)
        .forEach(r => {
          console.log(`  • ${r.tool}: ${r.error || r.result?.error?.message}`);
        });
    }
  }

  private getTestParams(toolName: string): any {
    // Return appropriate test parameters based on tool name
    const testParams: Record<string, any> = {
      // CRM Connection
      'uisp_test_connection': {},
      
      // CRM Client Tools
      'uisp_search_clients': { search: 'test@example.com' },
      'uisp_get_client': { clientId: '123' },
      'uisp_get_client_services': { clientId: '123' },
      'uisp_get_client_balance': { clientId: '123' },
      'uisp_update_client': { clientId: '123', updates: { firstName: 'Test' } },
      'uisp_get_client_contacts': { clientId: '123' },
      'uisp_get_client_tags': { clientId: '123' },
      
      // CRM Payment Tools
      'uisp_create_payment': { clientId: '123', amount: 100, method: 'cash' },
      'uisp_get_payments': { clientId: '123' },
      'uisp_get_payment_methods': {},
      'uisp_get_invoices': { clientId: '123' },
      'uisp_send_invoice': { invoiceId: '456' },
      'uisp_generate_invoice_pdf': { invoiceId: '456' },
      'uisp_apply_credit': { clientId: '123', amount: 50, description: 'Test credit' },
      
      // CRM Service Tools
      'uisp_get_service_plans': {},
      'uisp_get_client_service_details': { serviceId: '789' },
      'uisp_suspend_service': { serviceId: '789', reason: 'Test suspension' },
      'uisp_unsuspend_service': { serviceId: '789' },
      'uisp_change_service_plan': { serviceId: '789', newServicePlanId: '10' },
      'uisp_get_service_statistics': { serviceId: '789' },
      
      // CRM Communication Tools
      'uisp_send_email': { clientId: '123', subject: 'Test', body: 'Test email' },
      'uisp_send_sms': { clientId: '123', message: 'Test SMS' },
      'uisp_get_email_queue': {},
      'uisp_create_ticket': { clientId: '123', subject: 'Test', description: 'Test ticket' },
      'uisp_get_tickets': { clientId: '123' },
      
      // NMS Site Tools
      'uisp_get_sites': {},
      'uisp_get_site_details': { siteId: 'site123' },
      'uisp_get_site_devices': { siteId: 'site123' },
      'uisp_get_site_traffic': { siteId: 'site123' },
      'uisp_get_site_qos': { siteId: 'site123' },
      'uisp_update_site_qos': { siteId: 'site123', enabled: true },
      'uisp_bind_crm_to_nms': { crmServiceId: '789', nmsSiteId: 'site123' },
      
      // NMS Device Tools
      'uisp_get_devices': {},
      'uisp_get_device_details': { deviceId: 'dev123' },
      'uisp_get_device_statistics': { deviceId: 'dev123' },
      'uisp_restart_device': { deviceId: 'dev123' },
      'uisp_get_device_interfaces': { deviceId: 'dev123' },
      'uisp_run_cable_test': { deviceId: 'dev123', interfaceName: 'eth0' },
      'uisp_get_mac_table': { deviceId: 'dev123' },
      'uisp_get_device_logs': { deviceId: 'dev123' },
      
      // NMS Diagnostic Tools
      'uisp_get_device_status': { deviceId: 'dev123' },
      'uisp_get_link_quality': { deviceId: 'dev123' },
      'uisp_get_traffic_flow': { deviceId: 'dev123' },
      'uisp_run_speed_test': { deviceId: 'dev123' },
      'uisp_trace_route': { deviceId: 'dev123', target: '8.8.8.8' },
      'uisp_get_dhcp_leases': { deviceId: 'dev123' },
      'uisp_get_outages': {},
      
      // NMS Wireless Tools
      'uisp_get_wireless_stations': { deviceId: 'dev123' },
      'uisp_get_signal_strength': { deviceId: 'dev123' },
      'uisp_scan_frequencies': { deviceId: 'dev123' },
      'uisp_get_airmax_capacity': { deviceId: 'dev123' },
      'uisp_optimize_frequency': { deviceId: 'dev123', mode: 'suggest' },
    };

    return testParams[toolName] || {};
  }

  private async cleanup() {
    console.log(chalk.yellow('\nCleaning up...'));
    
    if (this.serverProcess) {
      this.serverProcess.kill();
    }
    
    await this.client.close();
    this.rl.close();
    
    console.log(chalk.green('✓ Test client stopped'));
    process.exit(0);
  }
}

// Start the test client
const client = new MCPTestClient();
client.start();